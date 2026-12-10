//! Each GET has one origin, one checked set of sockets and no ambient proxy or session.
use super::{
    absolute, base64_encode, meta_content, page_title, sniff, MAX_OG_BYTES, MAX_PAGE_BYTES,
    MAX_TITLE, MAX_URL,
};
use reqwest::{header, Client, Response};
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::time::Duration;
use tauri::Url;
use tokio::time::{timeout_at, Instant};
use ureq::rustls;

const MAX_REDIRECTS: usize = 5;
// These codes cross the Tauri boundary. The archive supplies the words in its current language.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
pub enum LookupError {
    #[serde(rename = "https_only")]
    HttpsOnly,
    #[serde(rename = "not_public")]
    NotPublic,
    #[serde(rename = "unavailable")]
    Unavailable,
}

fn public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !ip.is_private()
        && !ip.is_loopback()
        && !ip.is_link_local()
        && !ip.is_documentation()
        && a != 0
        && a < 224 // multicast, reserved and limited broadcast
        && !matches!((a, b), (100, 64..=127) | (198, 18..=19))
        && !matches!((a, b, c), (192, 0, 0) | (192, 88, 99))
}

fn public_ip(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => public_v4(v4),
        IpAddr::V6(v6) => {
            let [a, b, c, d, e, f, hi, lo] = v6.segments();
            // The well-known NAT64 prefix reaches its embedded IPv4 destination.
            if [a, b, c, d, e, f] == [0x64, 0xff9b, 0, 0, 0, 0] {
                return public_v4(Ipv4Addr::from_bits((u32::from(hi) << 16) | u32::from(lo)));
            }
            // Global unicast, excluding protocol assignments, documentation and 6to4.
            (0x2000..0x4000).contains(&a)
                && !matches!(
                    (a, b),
                    (0x2001, 0..=0x1ff | 0xdb8) | (0x2002, _) | (0x3fff, 0..=0x0fff)
                )
        }
    }
}

trait Network {
    async fn resolve(&mut self, name: &str) -> Result<Vec<SocketAddr>, LookupError>;
    async fn get(
        &mut self,
        url: &Url,
        addresses: &[SocketAddr],
        accept: &str,
    ) -> Result<Response, LookupError>;
}

struct Web {
    user_agent: String,
}

// This client serves exactly one URL. Its connector has no path back to system DNS.
struct PinnedAddresses(Vec<SocketAddr>);

impl reqwest::dns::Resolve for PinnedAddresses {
    fn resolve(&self, _: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let addresses: reqwest::dns::Addrs = Box::new(self.0.clone().into_iter());
        Box::pin(std::future::ready(Ok(addresses)))
    }
}

// The hop loop owns redirects. Build the client here so all connections use its checked sockets.
fn direct_client(
    transport: reqwest::ClientBuilder,
    addresses: &[SocketAddr],
) -> Result<Client, LookupError> {
    transport
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .dns_resolver(PinnedAddresses(addresses.to_vec()))
        .connect_timeout(Duration::from_secs(8))
        .build()
        .map_err(|_| LookupError::Unavailable)
}

fn webpki_transport() -> Result<reqwest::ClientBuilder, LookupError> {
    // Use the same bundled roots as the archive's original HTTPS client. Certificate
    // verification runs locally and never fetches extra material from a certificate URL.
    let roots = rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    };
    let tls = rustls::ClientConfig::builder_with_provider(
        rustls::crypto::ring::default_provider().into(),
    )
    .with_safe_default_protocol_versions()
    .map_err(|_| LookupError::Unavailable)?
    .with_root_certificates(roots)
    .with_no_client_auth();
    Ok(Client::builder().tls_backend_preconfigured(tls))
}

fn https_request(
    url: &Url,
    addresses: &[SocketAddr],
    user_agent: &str,
    accept: &str,
) -> Result<reqwest::RequestBuilder, LookupError> {
    Ok(
        direct_client(webpki_transport()?.https_only(true), addresses)?
            .get(url.clone())
            .header(header::USER_AGENT, user_agent)
            .header(header::ACCEPT, accept),
    )
}

impl Network for Web {
    async fn resolve(&mut self, name: &str) -> Result<Vec<SocketAddr>, LookupError> {
        tokio::net::lookup_host((name, 443))
            .await
            .map(Iterator::collect)
            .map_err(|_| LookupError::Unavailable)
    }

    async fn get(
        &mut self,
        url: &Url,
        addresses: &[SocketAddr],
        accept: &str,
    ) -> Result<Response, LookupError> {
        https_request(url, addresses, &self.user_agent, accept)?
            .send()
            .await
            .map_err(|_| LookupError::Unavailable)
    }
}

async fn destinations(net: &mut impl Network, url: &Url) -> Result<Vec<SocketAddr>, LookupError> {
    if url.scheme() != "https" {
        return Err(LookupError::HttpsOnly);
    }
    if url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.as_str().len() > MAX_URL
    {
        return Err(LookupError::NotPublic);
    }
    let addresses = if let Some(name) = url.domain() {
        let last_label = name.trim_end_matches('.').rsplit('.').next();
        if matches!(last_label, Some("localhost" | "local" | "internal")) {
            return Err(LookupError::NotPublic);
        }
        net.resolve(name).await?
    } else {
        let ip = url
            .host_str()
            .ok_or(LookupError::NotPublic)?
            .trim_matches(['[', ']'])
            .parse()
            .map_err(|_| LookupError::NotPublic)?;
        vec![SocketAddr::new(ip, 443)]
    };
    if addresses.is_empty() {
        return Err(LookupError::Unavailable);
    }
    if addresses
        .iter()
        .any(|addr| addr.port() != 443 || !public_ip(addr.ip()))
    {
        return Err(LookupError::NotPublic);
    }
    Ok(addresses)
}

async fn fetch(
    net: &mut impl Network,
    mut url: Url,
    accept: &str,
    limit: usize,
) -> Result<(Url, Vec<u8>), LookupError> {
    for redirects in 0..=MAX_REDIRECTS {
        let addresses = destinations(net, &url).await?;
        let mut response = net.get(&url, &addresses, accept).await?;
        if matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
            if redirects == MAX_REDIRECTS {
                break;
            }
            let location = response
                .headers()
                .get(header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or(LookupError::Unavailable)?;
            url = absolute(&url, location).ok_or(LookupError::NotPublic)?;
            continue;
        }
        if !response.status().is_success() {
            return Err(LookupError::Unavailable);
        }
        let mut bytes = Vec::new();
        while bytes.len() < limit {
            let Some(chunk) = response
                .chunk()
                .await
                .map_err(|_| LookupError::Unavailable)?
            else {
                break;
            };
            let take = chunk.len().min(limit - bytes.len());
            bytes.extend_from_slice(&chunk[..take]);
        }
        return Ok((url, bytes));
    }
    Err(LookupError::Unavailable)
}

async fn lookup(
    net: &mut impl Network,
    address: &str,
    budget: Duration,
) -> Result<Value, LookupError> {
    let deadline = Instant::now() + budget;
    if address.len() > MAX_URL {
        return Err(LookupError::NotPublic);
    }
    let url = Url::parse(address).map_err(|_| match address.trim_start().split_once(':') {
        Some((scheme, _)) if scheme.eq_ignore_ascii_case("https") => LookupError::NotPublic,
        _ => LookupError::HttpsOnly,
    })?;
    let page = fetch(net, url, "text/html,application/xhtml+xml", MAX_PAGE_BYTES);
    let (final_url, bytes) = timeout_at(deadline, page)
        .await
        .map_err(|_| LookupError::Unavailable)??;
    let html = String::from_utf8_lossy(&bytes);
    let title: String = page_title(&html)
        .unwrap_or_default()
        .chars()
        .take(MAX_TITLE)
        .collect();
    let mut poster = String::new();
    if let Some(image_url) = meta_content(&html, &["og:image", "twitter:image"])
        .and_then(|candidate| absolute(&final_url, &candidate))
    {
        let image = fetch(net, image_url, "image/*", MAX_OG_BYTES);
        if let Ok(Ok((_, bytes))) = timeout_at(deadline, image).await {
            if sniff(&bytes).is_some() {
                poster = base64_encode(&bytes);
            }
        }
    }
    Ok(json!({"url": address, "title": title, "poster": poster}))
}

pub(super) async fn reference(url: &str, user_agent: String) -> Result<Value, LookupError> {
    lookup(&mut Web { user_agent }, url, Duration::from_secs(20)).await
}

// ── Reading a site (0.3-H4): the API the tests hold; today's reader stands behind it until the checks are built ──

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Refusal {
    HttpsOnly,
    HasPort,
    HasCredentials,
    TooLong,
    LocalName,
    NotPublic,
    NoAddress,
    Unreachable,
    BadRedirect,
    BadLocation,
    TooManyRedirects,
    Forbidden,
    NotFound,
    HttpStatus,
    Encoded,
    WrongType,
    TooLarge,
    RequestLimit,
    ByteLimit,
    TimedOut,
    NotInReading,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Want {
    Page,
    Style,
    File,
}

pub(crate) struct Got {
    pub(crate) asked: Url,
    pub(crate) url: Url,
    pub(crate) mime: String,
    pub(crate) charset: Option<String>,
    pub(crate) bytes: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Purpose {
    Read,
    Bring,
}

fn request_on(
    transport: reqwest::ClientBuilder,
    url: &Url,
    addresses: &[SocketAddr],
    user_agent: &str,
    accept: &str,
) -> Result<reqwest::RequestBuilder, LookupError> {
    Ok(direct_client(transport, addresses)?
        .get(url.clone())
        .header(header::USER_AGENT, user_agent)
        .header(header::ACCEPT, accept))
}

async fn take(
    net: &mut impl Network,
    asked: Url,
    _want: Want,
    cap: usize,
    _charge: &(dyn Fn(usize) -> bool + Sync),
) -> Result<Got, Refusal> {
    let (url, bytes) = fetch(net, asked.clone(), "*/*", cap)
        .await
        .map_err(|_| Refusal::Unreachable)?;
    Ok(Got { asked, url, mime: String::new(), charset: None, bytes })
}

pub(crate) struct Operation {
    #[allow(dead_code)]
    pub(crate) purpose: Purpose,
}

impl Operation {
    pub(crate) fn new(purpose: Purpose, _now: Instant) -> Self {
        Self { purpose }
    }

    async fn take(&self, net: &mut impl Network, address: &str, want: Want) -> Result<Got, Refusal> {
        let url = Url::parse(address).map_err(|_| Refusal::Unreachable)?;
        take(net, url, want, 6_000_000, &|_| true).await
    }
}

#[cfg(test)]
mod tests;
