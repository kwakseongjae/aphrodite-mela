use super::*;
use std::collections::VecDeque;
use std::io::ErrorKind;
use std::net::TcpListener;
use tauri::async_runtime::block_on;
use tauri::http::Response;

const PAGE: &str = "https://page.example/start";
const PUBLIC: &str = "93.184.216.34:443";
const OTHER: &str = "[2606:4700:4700::1111]:443";
const LOCAL_WAIT: Duration = Duration::from_secs(3);

#[test]
fn only_public_ipv4_destinations_and_their_mapped_forms_pass() {
    for address in [
        "0.0.0.0",
        "0.1.2.3",
        "10.255.0.1",
        "127.0.0.1",
        "127.255.255.254",
        "169.254.169.254",
        "172.16.0.0",
        "172.31.255.255",
        "192.168.255.255",
        "100.64.0.0",
        "100.127.255.255",
        "224.0.0.1",
        "239.255.255.255",
        "240.0.0.1",
        "255.255.255.255",
        "192.0.2.1",
        "198.19.255.255",
        "203.0.113.1",
    ] {
        let v4: std::net::Ipv4Addr = address.parse().unwrap();
        assert!(!public_ip(v4.into()), "{address}");
        assert!(!public_ip(v4.to_ipv6_mapped().into()), "mapped {address}");
    }
    for address in [
        "1.1.1.1",
        "100.63.255.255",
        "100.128.0.0",
        "172.15.255.255",
        "172.32.0.0",
    ] {
        let v4: std::net::Ipv4Addr = address.parse().unwrap();
        assert!(public_ip(v4.into()), "{address}");
        assert!(public_ip(v4.to_ipv6_mapped().into()), "mapped {address}");
    }
}

#[test]
fn only_public_ipv6_destinations_pass() {
    for address in [
        "::",
        "::1",
        "fc00::",
        "fdff::1",
        "fe80::",
        "febf::1",
        "fec0::1",
        "ff02::1",
        "::127.0.0.1",
        "64:ff9b::7f00:1",
        "64:ff9b:1::1",
        "2002:7f00:1::1",
        "2001:db8::1",
        "3fff:fff::1",
    ] {
        assert!(!public_ip(address.parse().unwrap()), "{address}");
    }
    assert!(public_ip("2606:4700:4700::1111".parse().unwrap()));
}

// Each hop must consume exactly one scripted DNS answer and connect to those exact sockets.
// An unexpected resolution or connection fails the test before it can do any I/O.
#[derive(Default)]
struct Script {
    dns: VecDeque<(&'static str, Vec<SocketAddr>)>,
    requests: VecDeque<(&'static str, Vec<SocketAddr>, reqwest::Response)>,
    dns_delay: Duration,
}

fn sockets(values: &[&str]) -> Vec<SocketAddr> {
    values.iter().map(|v| v.parse().unwrap()).collect()
}

impl Script {
    fn answer(&mut self, name: &'static str, addresses: &[&str]) {
        self.dns.push_back((name, sockets(addresses)));
    }

    fn hop(&mut self, url: &'static str, addresses: &[&str], response: Response<Vec<u8>>) {
        self.requests
            .push_back((url, sockets(addresses), response.into()));
    }

    fn lookup(mut self, url: &str) -> Result<Value, LookupError> {
        let result = block_on(lookup(&mut self, url, Duration::from_secs(1)));
        assert!(self.dns.is_empty(), "expected another DNS lookup");
        assert!(self.requests.is_empty(), "expected another request");
        result
    }
}

impl Network for Script {
    async fn resolve(&mut self, name: &str) -> Result<Vec<SocketAddr>, LookupError> {
        let (expected, addresses) = self.dns.pop_front().expect("unexpected DNS lookup");
        assert_eq!(name, expected);
        if !self.dns_delay.is_zero() {
            tokio::time::sleep(self.dns_delay).await;
        }
        Ok(addresses)
    }

    async fn get(
        &mut self,
        url: &Url,
        addresses: &[SocketAddr],
        _: &str,
    ) -> Result<reqwest::Response, LookupError> {
        let (expected, pinned, response) =
            self.requests.pop_front().expect("unexpected connection");
        assert_eq!(url.as_str(), expected);
        assert_eq!(addresses, pinned);
        Ok(response)
    }
}

fn redirect(location: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(302)
        .header("Location", location)
        .body(vec![])
        .unwrap()
}

fn body(bytes: &[u8]) -> Response<Vec<u8>> {
    Response::new(bytes.to_vec())
}

#[test]
fn local_names_credentials_ports_and_private_literals_are_refused_before_dns() {
    for url in [
        "https://LOCALHOST./",
        "https://board.localhost/",
        "https://Studio.LoCaL./",
        "https://board.INTERNAL/",
        "https://page.example:8443/",
        "https://person:pass@page.example/",
        "https://person@page.example/",
        "https://127.0.0.1/",
        "https://2130706433/",
        "https://0x7f.1/",
        "https://0177.0.0.1/",
        "https://[fe80::1%25en0]/",
        "https://[::ffff:127.0.0.1]/",
        "https://[fd00::1]/",
    ] {
        assert_eq!(
            Script::default().lookup(url),
            Err(LookupError::NotPublic),
            "{url}"
        );
    }
}

#[test]
fn only_https_addresses_can_be_looked_up() {
    for address in ["http://page.example/", "page.example", "file:///page"] {
        assert_eq!(
            Script::default().lookup(address),
            Err(LookupError::HttpsOnly)
        );
    }
}

#[test]
fn one_private_dns_answer_refuses_the_whole_hop() {
    for answers in [
        vec!["127.0.0.1:443"],
        vec![PUBLIC, "[::ffff:10.0.0.1]:443"],
        vec!["[fe80::1]:443", PUBLIC],
    ] {
        let mut script = Script::default();
        script.answer("page.example", &answers);
        assert_eq!(script.lookup(PAGE), Err(LookupError::NotPublic));
    }
}

#[test]
fn each_redirect_rechecks_the_address_and_transport() {
    for (location, error) in [
        ("https://192.168.0.1/", LookupError::NotPublic),
        ("http://page.example/", LookupError::HttpsOnly),
        ("//page.example:444/", LookupError::NotPublic),
        ("https://me@page.example/", LookupError::NotPublic),
    ] {
        let mut script = Script::default();
        script.answer("page.example", &[PUBLIC]);
        script.hop(PAGE, &[PUBLIC], redirect(location));
        assert_eq!(script.lookup(PAGE), Err(error), "{location}");
    }
    let mut script = Script::default();
    script.answer("page.example", &[PUBLIC]);
    script.hop(PAGE, &[PUBLIC], redirect("/next"));
    script.answer("page.example", &["127.0.0.1:443"]);
    assert_eq!(script.lookup(PAGE), Err(LookupError::NotPublic));
}

#[test]
fn redirect_limit_stops_before_the_next_lookup() {
    let mut script = Script::default();
    for _ in 0..=MAX_REDIRECTS {
        script.answer("page.example", &[PUBLIC]);
        script.hop(PAGE, &[PUBLIC], redirect("/start"));
    }
    assert_eq!(script.lookup(PAGE), Err(LookupError::Unavailable));
}

#[test]
fn one_deadline_covers_dns_redirects_and_the_optional_picture() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .start_paused(true)
        .build()
        .unwrap();
    runtime.block_on(async {
        let budget = Duration::from_secs(10);
        for picture in [false, true] {
            let start = Instant::now();
            let mut script = Script { dns_delay: Duration::from_secs(6), ..Default::default() };
            script.answer("page.example", &[PUBLIC]);
            // Each DNS answer individually fits the budget, but the second one arrives too late.
            script.answer("next.example", &[OTHER]);
            let response = if picture {
                body(br#"<title>Sky</title><meta property="og:image" content="https://next.example/sky">"#)
            } else {
                redirect("https://next.example/sky")
            };
            script.hop(PAGE, &[PUBLIC], response);
            let result = lookup(&mut script, PAGE, budget).await;
            if picture {
                assert_eq!(result.unwrap(), json!({"url":PAGE,"title":"Sky","poster":""}));
            } else {
                assert_eq!(result, Err(LookupError::Unavailable));
            }
            assert_eq!(Instant::now() - start, budget);
            assert!(script.dns.is_empty());
        }
    });
}

#[test]
fn the_reader_keeps_at_most_the_requested_number_of_bytes() {
    let url = Url::parse(PAGE).unwrap();
    for limit in [MAX_PAGE_BYTES, MAX_OG_BYTES] {
        let mut script = Script::default();
        script.answer("page.example", &[PUBLIC]);
        script.hop(PAGE, &[PUBLIC], Response::new(vec![42; limit + 1]));
        let (_, bytes) = block_on(fetch(&mut script, url.clone(), "*/*", limit)).unwrap();
        assert_eq!(bytes.len(), limit);
    }
}

#[test]
fn the_client_resolver_can_only_return_the_checked_sockets() {
    use reqwest::dns::Resolve;
    let addresses = sockets(&[PUBLIC, OTHER]);
    let pinned = PinnedAddresses(addresses.clone());
    let resolved = block_on(pinned.resolve("page.example".parse().unwrap())).unwrap();
    assert_eq!(resolved.collect::<Vec<_>>(), addresses);
}

#[test]
fn the_production_get_connects_to_the_pinned_socket() {
    block_on(async {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let socket = listener.local_addr().unwrap();
        let url = Url::parse("https://reference.invalid./").unwrap();
        let request = tokio::spawn(async move {
            let mut web = Web {
                user_agent: "Aphrodite/test".into(),
            };
            web.get(&url, &[socket], "text/html").await
        });
        let (connection, _) = tokio::time::timeout(LOCAL_WAIT, listener.accept())
            .await
            .expect("the pinned listener received no connection")
            .unwrap();
        drop(connection); // The TCP connection is the observation. There is no TLS server.
        assert!(request.await.unwrap().is_err());
    });
}

#[test]
fn the_production_get_ignores_environment_proxies() {
    let proxy = TcpListener::bind("127.0.0.1:0").unwrap();
    proxy.set_nonblocking(true).unwrap();
    // Only the child gets this environment. Run the same real GET and require its origin to accept.
    let pin_test = concat!(
        module_path!(),
        "::the_production_get_connects_to_the_pinned_socket"
    );
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            pin_test.split_once("::").unwrap().1,
            "--nocapture",
        ])
        .env(
            "HTTPS_PROXY",
            format!("http://{}", proxy.local_addr().unwrap()),
        )
        .env_remove("https_proxy")
        .env_remove("NO_PROXY")
        .env_remove("no_proxy")
        .output()
        .unwrap();
    assert!(
        matches!(proxy.accept(), Err(e) if e.kind() == ErrorKind::WouldBlock),
        "the environment proxy received a connection"
    );
    let stdout = String::from_utf8_lossy(&output.stdout);
    assert!(
        output.status.success() && stdout.contains("1 passed;"),
        "{stdout}{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

#[test]
fn the_production_client_has_no_system_proxy_matcher() {
    block_on(async {
        // Reqwest adds a matcher at build time even on a machine with no proxy configured.
        // The default client is a control for the Debug field on this version of reqwest.
        let default = webpki_transport().unwrap().build().unwrap();
        assert!(format!("{default:?}").contains("proxies:"));
        let url = Url::parse(PAGE).unwrap();
        let (client, _) = https_request(&url, &sockets(&[PUBLIC]), "Aphrodite/test", "*/*")
            .unwrap()
            .build_split();
        assert!(
            !format!("{client:?}").contains("proxies:"),
            "a proxy matcher is installed"
        );
    });
}

#[test]
fn the_client_returns_the_redirect_to_the_hop_loop() {
    let origin = tiny_http::Server::http("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", origin.server_addr());
    let target = TcpListener::bind("127.0.0.1:0").unwrap();
    target.set_nonblocking(true).unwrap();
    let location = format!("http://{}/", target.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        let request = origin
            .recv_timeout(LOCAL_WAIT)
            .unwrap()
            .expect("no request at origin");
        let location = tiny_http::Header::from_bytes("Location", location).unwrap();
        request
            .respond(tiny_http::Response::empty(302).with_header(location))
            .unwrap();
    });
    // Use the production final client constructor with a plaintext loopback transport.
    // This exercises an actual redirect without adding a test CA to the HTTPS trust store.
    let response = block_on(async {
        direct_client(webpki_transport().unwrap(), &[])
            .unwrap()
            .get(url)
            .timeout(LOCAL_WAIT)
            .send()
            .await
    });
    server.join().unwrap();
    assert!(
        matches!(target.accept(), Err(e) if e.kind() == ErrorKind::WouldBlock),
        "the redirect target received a connection"
    );
    assert_eq!(response.unwrap().status(), reqwest::StatusCode::FOUND);
}

#[test]
fn the_https_request_keeps_the_origin_name_and_sends_only_lookup_headers() {
    let url = Url::parse(PAGE).unwrap();
    block_on(async {
        let request = https_request(&url, &sockets(&[PUBLIC]), "Aphrodite/test", "text/html")
            .unwrap()
            .build()
            .unwrap();
        assert_eq!(request.url(), &url);
        assert_eq!(request.method(), reqwest::Method::GET);
        assert_eq!(request.headers()[header::USER_AGENT], "Aphrodite/test");
        assert_eq!(request.headers()[header::ACCEPT], "text/html");
        for header in [
            header::COOKIE,
            header::AUTHORIZATION,
            header::PROXY_AUTHORIZATION,
            header::REFERER,
        ] {
            assert!(!request.headers().contains_key(header));
        }
    });
}

#[test]
fn public_hops_keep_the_title_and_resolve_the_picture_from_the_final_page() {
    let mut script = Script::default();
    script.answer("page.example", &[PUBLIC]);
    script.hop(
        PAGE,
        &[PUBLIC],
        redirect("https://other.example:443/work/page"),
    );
    script.answer("other.example", &[OTHER, PUBLIC]);
    script.hop(
        "https://other.example/work/page",
        &[OTHER, PUBLIC],
        body(
            r#"<title>İstanbul &amp; light</title><meta property="og:image" content="hero.jpg">"#
                .as_bytes(),
        ),
    );
    script.answer("other.example", &[OTHER]);
    script.hop(
        "https://other.example/work/hero.jpg",
        &[OTHER],
        redirect("https://1.1.1.1/cover.jpg"),
    );
    let jpg = [0xff, 0xd8, 0xff, 0xd9];
    script.hop("https://1.1.1.1/cover.jpg", &["1.1.1.1:443"], body(&jpg));
    assert_eq!(
        script.lookup(PAGE).unwrap(),
        json!({"url":PAGE,"title":"İstanbul & light","poster":base64_encode(&jpg)})
    );
}

#[test]
fn a_refused_picture_keeps_the_public_title() {
    for (image, redirects) in [
        ("http://pictures.example/sky", false),
        ("https://pictures.example/sky", true),
    ] {
        let mut script = Script::default();
        script.answer("page.example", &[PUBLIC]);
        script.hop(
            PAGE,
            &[PUBLIC],
            body(
                format!(r#"<title>Sky</title><meta name="twitter:image" content="{image}">"#)
                    .as_bytes(),
            ),
        );
        if redirects {
            script.answer("pictures.example", &[OTHER]);
            script.hop(
                "https://pictures.example/sky",
                &[OTHER],
                redirect("//covers.example/a.jpg"),
            );
            script.answer("covers.example", &[PUBLIC, "169.254.1.1:443"]);
        }
        assert_eq!(
            script.lookup(PAGE).unwrap(),
            json!({"url":PAGE,"title":"Sky","poster":""})
        );
    }
}
