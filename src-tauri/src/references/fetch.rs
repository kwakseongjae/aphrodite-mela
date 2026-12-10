//! Each GET has one origin, one checked set of sockets and no ambient proxy or session.
use super::{
    absolute, base64_encode, meta_content, page_title, sniff, MAX_OG_BYTES, MAX_PAGE_BYTES,
    MAX_TITLE, MAX_URL,
};
use reqwest::{header, Client, Response};
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Mutex;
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

/// Why one request of a site's reading brought nothing back (0.3-H4). The shell gets the code and the screens write the
/// sentence. The first six are refused before any request, and the title lookup folds all of them into its three.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Refusal {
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

impl Refusal {
    pub(super) fn code(self) -> &'static str {
        match self {
            Self::HttpsOnly => "https_only",
            Self::HasPort => "has_port",
            Self::HasCredentials => "has_credentials",
            Self::TooLong => "too_long",
            Self::LocalName => "local_name",
            Self::NotPublic => "not_public",
            Self::NoAddress => "no_address",
            Self::Unreachable => "unreachable",
            Self::BadRedirect | Self::BadLocation => "bad_redirect",
            Self::TooManyRedirects => "too_many_redirects",
            Self::Forbidden => "forbidden",
            Self::NotFound => "not_found",
            Self::HttpStatus => "http_status",
            Self::Encoded => "encoded",
            Self::WrongType => "wrong_type",
            Self::TooLarge => "too_large",
            Self::RequestLimit => "request_limit",
            Self::ByteLimit => "byte_limit",
            Self::TimedOut => "timed_out",
            Self::NotInReading => "not_in_reading",
        }
    }

    // The title lookup answers exactly as it did before it shared its hops with the site reader.
    fn lookup(self) -> LookupError {
        match self {
            Self::HttpsOnly => LookupError::HttpsOnly,
            Self::HasPort
            | Self::HasCredentials
            | Self::TooLong
            | Self::LocalName
            | Self::NotPublic
            | Self::BadLocation => LookupError::NotPublic,
            _ => LookupError::Unavailable,
        }
    }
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
        // No decoding, even if a later feature turns it on: a Content-Encoding has to reach the check that refuses it.
        .no_gzip()
        .no_brotli()
        .no_zstd()
        .no_deflate()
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
    request_on(webpki_transport()?.https_only(true), url, addresses, user_agent, accept)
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
        .header(header::ACCEPT, accept)
        .header(header::ACCEPT_ENCODING, "identity"))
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

/// Everything about an address that is known before DNS: the scheme, no port, no credentials, its length, no local name, and
/// a literal address that is public.
fn precheck(url: &Url) -> Result<(), Refusal> {
    if url.scheme() != "https" {
        return Err(Refusal::HttpsOnly);
    }
    if url.port().is_some() {
        return Err(Refusal::HasPort);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(Refusal::HasCredentials);
    }
    if url.as_str().len() > MAX_URL {
        return Err(Refusal::TooLong);
    }
    match url.domain() {
        Some(name) => {
            let last_label = name.trim_end_matches('.').rsplit('.').next();
            if matches!(last_label, Some("localhost" | "local" | "internal")) {
                return Err(Refusal::LocalName);
            }
        }
        None => {
            let ip: IpAddr = url
                .host_str()
                .ok_or(Refusal::NotPublic)?
                .trim_matches(['[', ']'])
                .parse()
                .map_err(|_| Refusal::NotPublic)?;
            if !public_ip(ip) {
                return Err(Refusal::NotPublic);
            }
        }
    }
    Ok(())
}

async fn destinations(net: &mut impl Network, url: &Url) -> Result<Vec<SocketAddr>, Refusal> {
    precheck(url)?;
    let addresses = match url.domain() {
        Some(name) => net.resolve(name).await.map_err(|_| Refusal::NoAddress)?,
        None => {
            let ip = url.host_str().unwrap_or_default().trim_matches(['[', ']']);
            vec![SocketAddr::new(ip.parse().map_err(|_| Refusal::NotPublic)?, 443)]
        }
    };
    if addresses.is_empty() {
        return Err(Refusal::NoAddress);
    }
    if addresses
        .iter()
        .any(|addr| addr.port() != 443 || !public_ip(addr.ip()))
    {
        return Err(Refusal::NotPublic);
    }
    Ok(addresses)
}

/// The redirect loop every reader shares: each hop is checked again from the start, the client follows none, at most five.
async fn hops(net: &mut impl Network, mut url: Url, accept: &str, until: Option<Instant>) -> Result<(Url, Response), Refusal> {
    // An operation's deadline is checked before each lookup and each connection, not only when its timer is next polled.
    let late = || until.is_some_and(|deadline| Instant::now() >= deadline);
    for redirects in 0..=MAX_REDIRECTS {
        if late() {
            return Err(Refusal::TimedOut);
        }
        let addresses = destinations(net, &url).await?;
        if late() {
            return Err(Refusal::TimedOut);
        }
        let response = net
            .get(&url, &addresses, accept)
            .await
            .map_err(|_| Refusal::Unreachable)?;
        if matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
            if redirects == MAX_REDIRECTS {
                break;
            }
            let location = response
                .headers()
                .get(header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or(Refusal::BadRedirect)?;
            url = absolute(&url, location).ok_or(Refusal::BadLocation)?;
            continue;
        }
        return Ok((url, response));
    }
    Err(Refusal::TooManyRedirects)
}

// The title lookup cuts a long page and keeps the start: a title is near the top.
async fn fetch(
    net: &mut impl Network,
    url: Url,
    accept: &str,
    limit: usize,
) -> Result<(Url, Vec<u8>), LookupError> {
    let (url, mut response) = hops(net, url, accept, None).await.map_err(Refusal::lookup)?;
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
    Ok((url, bytes))
}

fn parse(address: &str) -> Result<Url, Refusal> {
    if address.len() > MAX_URL {
        return Err(Refusal::TooLong);
    }
    Url::parse(address).map_err(|_| match address.trim_start().split_once(':') {
        Some((scheme, _)) if scheme.eq_ignore_ascii_case("https") => Refusal::NotPublic,
        _ => Refusal::HttpsOnly,
    })
}

async fn lookup(
    net: &mut impl Network,
    address: &str,
    budget: Duration,
) -> Result<Value, LookupError> {
    let deadline = Instant::now() + budget;
    let url = parse(address).map_err(Refusal::lookup)?;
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

// ── Reading a site (0.3-H4) ─────────────────────────────────────────────────────────────────────
// The page, its stylesheets and, when the page is brought in, its pictures and fonts. Each one takes the hops above, then
// its status, its encoding, its type and its size are checked, and each refusal has a code of its own. Bytes stay bytes:
// the import engine decodes them, with the header's charset as its hint. Scripts have no kind here and are never fetched.

/// What one request of a site's reading may bring back.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Want {
    Page,
    Style,
    File,
}

impl Want {
    fn accept(self) -> &'static str {
        match self {
            Self::Page => "text/html,application/xhtml+xml",
            Self::Style => "text/css",
            Self::File => "image/*,font/*",
        }
    }
}

pub(super) struct Got {
    pub(super) asked: Url,
    pub(super) url: Url,
    pub(super) mime: String,
    pub(super) charset: Option<String>,
    pub(super) bytes: Vec<u8>,
}

/// The header's type, lowercased without its parameters, and its charset label as the server wrote it.
fn content_type(response: &Response) -> (String, Option<String>) {
    let value = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let mut parts = value.split(';');
    let essence = parts.next().unwrap_or("").trim().to_ascii_lowercase();
    let charset = parts
        .find_map(|part| {
            let (key, label) = part.split_once('=')?;
            key.trim().eq_ignore_ascii_case("charset").then(|| label.trim().trim_matches('"').to_string())
        })
        .filter(|label| !label.is_empty() && label.len() <= 40);
    (essence, charset)
}

/// A picture or a font by its first bytes, whatever the header said: the kinds a brought-in page carries. Video, sound and
/// SVG are not among them.
fn page_file(head: &[u8]) -> Option<&'static str> {
    crate::board::page_asset(head).filter(|mime| mime.starts_with("image/") || mime.starts_with("font/"))
}

async fn take(
    net: &mut impl Network,
    asked: Url,
    want: Want,
    cap: usize,
    charge: &(dyn Fn(usize) -> bool + Sync),
    until: Option<Instant>,
) -> Result<Got, Refusal> {
    let (url, mut response) = hops(net, asked.clone(), want.accept(), until).await?;
    match response.status().as_u16() {
        200..=299 => {}
        // A sign-in or a wall: not guessed at further.
        401 | 403 => return Err(Refusal::Forbidden),
        404 | 410 => return Err(Refusal::NotFound),
        _ => return Err(Refusal::HttpStatus),
    }
    let encoded = response.headers().get_all(header::CONTENT_ENCODING).iter().any(|value| {
        !value.as_bytes().eq_ignore_ascii_case(b"identity")
    });
    if encoded {
        return Err(Refusal::Encoded);
    }
    let (essence, charset) = content_type(&response);
    let typed = match want {
        Want::Page => matches!(essence.as_str(), "text/html" | "application/xhtml+xml"),
        Want::Style => essence == "text/css",
        Want::File => true,
    };
    if !typed {
        return Err(Refusal::WrongType);
    }
    let declared = response.content_length();
    if declared.is_some_and(|length| length > cap as u64) {
        return Err(Refusal::TooLarge);
    }
    // A declared length is charged before the body is read, so a resource past the total leaves nothing behind.
    let prepaid = declared.is_some_and(|length| length > 0);
    if let Some(length) = declared.filter(|_| prepaid) {
        if !charge(length as usize) {
            return Err(Refusal::ByteLimit);
        }
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| Refusal::Unreachable)? {
        if bytes.len() + chunk.len() > cap {
            return Err(Refusal::TooLarge);
        }
        if !prepaid && !charge(chunk.len()) {
            return Err(Refusal::ByteLimit);
        }
        let sniffed = bytes.len() >= 16;
        bytes.extend_from_slice(&chunk);
        if want == Want::File && !sniffed && bytes.len() >= 16 && page_file(&bytes).is_none() {
            return Err(Refusal::WrongType);
        }
    }
    let mime = match want {
        Want::File => page_file(&bytes).ok_or(Refusal::WrongType)?.to_string(),
        _ => essence,
    };
    Ok(Got { asked, url, mime, charset, bytes })
}

/// Reading a site, or bringing one of its pages in. Visible to the crate only because a command takes it as its argument.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Purpose {
    Read,
    Bring,
}

/// The planner's budgets (brief 0.3-H4 §1): requests by kind, bytes in total and one deadline for the whole operation.
pub(super) struct Limits {
    pub(super) styles: usize,
    pub(super) files: usize,
    pub(super) bytes: usize,
    pub(super) time: Duration,
}

pub(super) const READING: Limits = Limits { styles: 12, files: 0, bytes: 6 << 20, time: Duration::from_secs(30) };
pub(super) const BRINGING: Limits = Limits { styles: 12, files: 60, bytes: 40 << 20, time: Duration::from_secs(60) };
/// One page or stylesheet: what the import engine reads of a text file (src/import/document.ts, MAX_TEXT_BYTES).
pub(super) const TEXT_BYTES: usize = 6_000_000;
/// One picture or font of a page brought in.
pub(super) const FILE_BYTES: usize = 8 << 20;
pub(super) const AT_ONCE: usize = 4;

struct Left {
    page: usize,
    styles: usize,
    files: usize,
    bytes: usize,
}

/// One reading or bringing-in. Every request of it is held here to its budgets and to its one deadline, which covers
/// DNS, every hop and every body; no request of it can go around them.
pub(super) struct Operation {
    pub(super) purpose: Purpose,
    deadline: Instant,
    left: Mutex<Left>,
    at_once: tokio::sync::Semaphore,
}

impl Operation {
    pub(super) fn new(purpose: Purpose, now: Instant) -> Self {
        let limits = match purpose {
            Purpose::Read => READING,
            Purpose::Bring => BRINGING,
        };
        Self {
            purpose,
            deadline: now + limits.time,
            left: Mutex::new(Left { page: 1, styles: limits.styles, files: limits.files, bytes: limits.bytes }),
            at_once: tokio::sync::Semaphore::new(AT_ONCE),
        }
    }

    async fn take(&self, net: &mut impl Network, address: &str, want: Want) -> Result<Got, Refusal> {
        let url = parse(address)?;
        precheck(&url)?;
        if want == Want::File && self.purpose == Purpose::Read {
            return Err(Refusal::NotInReading);
        }
        if Instant::now() >= self.deadline {
            return Err(Refusal::TimedOut);
        }
        {
            let mut left = self.left.lock().unwrap();
            let count = match want {
                Want::Page => &mut left.page,
                Want::Style => &mut left.styles,
                Want::File => &mut left.files,
            };
            *count = count.checked_sub(1).ok_or(Refusal::RequestLimit)?;
        }
        let cap = if want == Want::File { FILE_BYTES } else { TEXT_BYTES };
        let charge = |size: usize| {
            let mut left = self.left.lock().unwrap();
            let Some(rest) = left.bytes.checked_sub(size) else { return false };
            left.bytes = rest;
            true
        };
        timeout_at(self.deadline, async {
            let _turn = self.at_once.acquire().await.map_err(|_| Refusal::Unreachable)?;
            take(net, url, want, cap, &charge, Some(self.deadline)).await
        })
        .await
        .map_err(|_| Refusal::TimedOut)?
    }

    pub(super) async fn take_web(&self, address: &str, want: Want, user_agent: String) -> Result<Got, Refusal> {
        self.take(&mut Web { user_agent }, address, want).await
    }
}

#[cfg(test)]
mod tests;
