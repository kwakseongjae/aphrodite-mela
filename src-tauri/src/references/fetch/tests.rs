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
    get_delay: Duration,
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
        if !self.get_delay.is_zero() {
            tokio::time::sleep(self.get_delay).await;
        }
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
        let mut names: Vec<&str> = request.headers().keys().map(|name| name.as_str()).collect();
        names.sort();
        assert_eq!(names, ["accept", "accept-encoding", "user-agent"], "no header but what a lookup needs");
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

// ── Reading a site (0.3-H4): the same hops as the title, then status, encoding, type and size, each with its own code ──

const GZIP: [u8; 29] = [
    31, 139, 8, 0, 0, 0, 0, 0, 0, 19, 179, 41, 176, 203, 200, 180, 209, 47, 176, 3, 0, 101, 210, 55, 109, 9, 0,
    0, 0,
];

fn typed(mime: &str, bytes: &[u8]) -> Response<Vec<u8>> {
    Response::builder()
        .header("Content-Type", mime)
        .body(bytes.to_vec())
        .unwrap()
}

impl Script {
    fn take(&mut self, url: &str, want: Want, cap: usize) -> Result<Got, Refusal> {
        let result = block_on(take(self, Url::parse(url).unwrap(), want, cap, &|_| true, None));
        assert!(self.dns.is_empty(), "expected another DNS lookup");
        assert!(self.requests.is_empty(), "expected another request");
        result
    }
}

#[test]
fn a_site_body_past_its_cap_is_refused_rather_than_cut() {
    for (want, mime) in [(Want::Page, "text/html"), (Want::Style, "text/css")] {
        for (size, whole) in [(64, true), (65, false)] {
            let mut script = Script::default();
            script.answer("page.example", &[PUBLIC]);
            script.hop(PAGE, &[PUBLIC], typed(mime, &vec![b'a'; size]));
            let got = script.take(PAGE, want, 64);
            if whole {
                assert_eq!(got.unwrap().bytes.len(), 64, "a body at its cap comes whole");
            } else {
                assert_eq!(got.err(), Some(Refusal::TooLarge), "half a {mime} is never kept");
            }
        }
    }
}

#[test]
fn a_site_read_carries_the_address_asked_for_and_the_final_one() {
    let mut script = Script::default();
    script.answer("page.example", &[PUBLIC]);
    script.hop(PAGE, &[PUBLIC], redirect("https://other.example/work/page"));
    script.answer("other.example", &[OTHER]);
    script.hop("https://other.example/work/page", &[OTHER], typed("text/html", b"<p>"));
    let got = script.take(PAGE, Want::Page, 64).unwrap();
    assert_eq!(
        (got.asked.as_str(), got.url.as_str()),
        (PAGE, "https://other.example/work/page")
    );
}

#[test]
fn a_site_body_stays_bytes_with_the_header_charset_beside_it() {
    let euc_kr = [0xc7, 0xd1, 0xb1, 0xdb];
    for (header, charset) in [
        ("text/html; charset=EUC-KR", Some("EUC-KR")),
        ("Text/HTML;Charset=\"euc-kr\"", Some("euc-kr")),
        ("text/html", None),
    ] {
        let mut script = Script::default();
        script.answer("page.example", &[PUBLIC]);
        script.hop(PAGE, &[PUBLIC], typed(header, &euc_kr));
        let got = script.take(PAGE, Want::Page, 64).unwrap();
        assert_eq!(got.bytes, euc_kr, "{header}: the bytes are the page's, not a lossy decoding");
        assert_eq!(got.charset.as_deref(), charset, "{header}");
        assert_eq!(got.mime, "text/html", "{header}");
    }
}

#[test]
fn each_resource_must_be_the_kind_it_was_asked_for() {
    let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
    let woff2 = b"wOF2\0\x01\0\0\0\0\0\0";
    let mp4 = b"\0\0\0\x18ftypmp42\0\0";
    let cases: [(Want, Option<&str>, &[u8], Result<&str, Refusal>); 12] = [
        (Want::Page, Some("text/html"), b"<p>", Ok("text/html")),
        (Want::Page, Some("application/xhtml+xml"), b"<p>", Ok("application/xhtml+xml")),
        (Want::Page, Some("text/plain"), b"<p>", Err(Refusal::WrongType)),
        (Want::Page, None, b"<p>", Err(Refusal::WrongType)),
        (Want::Style, Some("text/css; charset=utf-8"), b"a{}", Ok("text/css")),
        (Want::Style, Some("text/html"), b"a{}", Err(Refusal::WrongType)),
        (Want::File, Some("text/html"), png, Ok("image/png")),
        (Want::File, None, woff2, Ok("font/woff2")),
        (Want::File, Some("image/png"), b"<html><p>not a picture</p>", Err(Refusal::WrongType)),
        (Want::File, Some("video/mp4"), mp4, Err(Refusal::WrongType)),
        (Want::File, Some("image/svg+xml"), b"<svg xmlns='http://www.w3.org/2000/svg'/>", Err(Refusal::WrongType)),
        (Want::File, Some("image/png"), b"", Err(Refusal::WrongType)),
    ];
    for (want, header, body, expected) in cases {
        let mut script = Script::default();
        script.answer("page.example", &[PUBLIC]);
        let response = match header {
            Some(mime) => typed(mime, body),
            None => Response::new(body.to_vec()),
        };
        script.hop(PAGE, &[PUBLIC], response);
        let got = script.take(PAGE, want, 64).map(|got| got.mime);
        assert_eq!(got.as_deref().map_err(|e| *e), expected, "{want:?} {header:?}");
    }
}

#[test]
fn a_compressed_body_is_refused_with_its_own_code_and_never_read() {
    for encoding in ["gzip", "br", "deflate", "zstd", "identity, gzip", "GZIP"] {
        let mut script = Script::default();
        script.answer("page.example", &[PUBLIC]);
        let response = Response::builder()
            .header("Content-Type", "text/html")
            .header("Content-Encoding", encoding)
            .body(GZIP.to_vec())
            .unwrap();
        script.hop(PAGE, &[PUBLIC], response);
        let charged = std::sync::atomic::AtomicUsize::new(0);
        let result = block_on(take(&mut script, Url::parse(PAGE).unwrap(), Want::Page, 64, &|n| {
            charged.fetch_add(n, std::sync::atomic::Ordering::SeqCst);
            true
        }, None));
        assert_eq!(result.err(), Some(Refusal::Encoded), "{encoding}");
        assert_eq!(charged.into_inner(), 0, "{encoding}: not one byte of the body was read");
    }
    let mut script = Script::default();
    script.answer("page.example", &[PUBLIC]);
    let plain = Response::builder()
        .header("Content-Type", "text/html")
        .header("Content-Encoding", "identity")
        .body(b"<p>".to_vec())
        .unwrap();
    script.hop(PAGE, &[PUBLIC], plain);
    assert_eq!(script.take(PAGE, Want::Page, 64).unwrap().bytes, b"<p>");
}

#[test]
fn sign_in_and_walls_have_a_code_of_their_own_and_a_login_page_is_a_page() {
    for (status, expected) in [
        (401, Err(Refusal::Forbidden)),
        (403, Err(Refusal::Forbidden)),
        (404, Err(Refusal::NotFound)),
        (410, Err(Refusal::NotFound)),
        (429, Err(Refusal::HttpStatus)),
        (500, Err(Refusal::HttpStatus)),
        (200, Ok(())),
    ] {
        let mut script = Script::default();
        script.answer("page.example", &[PUBLIC]);
        let response = Response::builder()
            .status(status)
            .header("Content-Type", "text/html")
            .body(br#"<form><input type="password" name="pw"></form>"#.to_vec())
            .unwrap();
        script.hop(PAGE, &[PUBLIC], response);
        assert_eq!(script.take(PAGE, Want::Page, 256).map(|_| ()), expected, "{status}");
    }
}

#[test]
fn a_resource_on_another_host_is_checked_like_the_page() {
    for (url, private, expected) in [
        ("https://cdn.example/site.css", true, Refusal::NotPublic),
        ("https://cdn.example:8443/site.css", false, Refusal::HasPort),
        ("https://me:pw@cdn.example/site.css", false, Refusal::HasCredentials),
        ("https://fonts.local/site.css", false, Refusal::LocalName),
        ("http://cdn.example/site.css", false, Refusal::HttpsOnly),
        ("https://127.0.0.1/site.css", false, Refusal::NotPublic),
    ] {
        let mut script = Script::default();
        if private {
            script.answer("cdn.example", &[PUBLIC, "[fd00::1]:443"]);
        }
        assert_eq!(script.take(url, Want::Style, 64).err(), Some(expected), "{url}");
    }
    let mut script = Script::default();
    script.answer("cdn.example", &[OTHER]);
    script.hop("https://cdn.example/site.css", &[OTHER], redirect("https://assets.example/site.css"));
    script.answer("assets.example", &["192.168.1.9:443"]);
    assert_eq!(
        script.take("https://cdn.example/site.css", Want::Style, 64).err(),
        Some(Refusal::NotPublic),
        "a stylesheet's redirect is checked again"
    );
}

#[test]
fn every_request_asks_for_an_uncompressed_body_and_carries_no_session() {
    let url = Url::parse(PAGE).unwrap();
    block_on(async {
        let request = https_request(&url, &sockets(&[PUBLIC]), "Aphrodite/test", "text/css")
            .unwrap()
            .build()
            .unwrap();
        assert_eq!(request.headers()[header::ACCEPT_ENCODING], "identity");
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
fn the_production_client_hands_back_a_compressed_body_as_it_came() {
    let origin = tiny_http::Server::http("127.0.0.1:0").unwrap();
    let url = Url::parse(&format!("http://{}/", origin.server_addr())).unwrap();
    let server = std::thread::spawn(move || {
        let request = origin
            .recv_timeout(LOCAL_WAIT)
            .unwrap()
            .expect("no request at origin");
        let asked: Vec<String> = request
            .headers()
            .iter()
            .filter(|h| h.field.equiv("Accept-Encoding"))
            .map(|h| h.value.to_string())
            .collect();
        // This server compresses whatever it was asked for.
        let response = tiny_http::Response::from_data(GZIP.to_vec())
            .with_header(tiny_http::Header::from_bytes("Content-Encoding", "gzip").unwrap())
            .with_header(tiny_http::Header::from_bytes("Content-Type", "text/html").unwrap());
        request.respond(response).unwrap();
        asked
    });
    // The production request and client, on a plaintext loopback transport, as the redirect test does.
    let response = block_on(async {
        let response = request_on(webpki_transport().unwrap(), &url, &[], "Aphrodite/test", "text/html")
            .unwrap()
            .timeout(LOCAL_WAIT)
            .send()
            .await
            .unwrap();
        let encoding = response.headers()[header::CONTENT_ENCODING].to_str().unwrap().to_string();
        (encoding, response.bytes().await.unwrap())
    });
    assert_eq!(server.join().unwrap(), ["identity"]);
    assert_eq!(response.0, "gzip", "the header is kept for the check to see");
    assert_eq!(&response.1[..], &GZIP[..], "the body is not decompressed");
}

#[test]
fn nothing_a_response_sets_is_sent_with_the_next_request() {
    let origin = tiny_http::Server::http("127.0.0.1:0").unwrap();
    let url = Url::parse(&format!("http://{}/", origin.server_addr())).unwrap();
    let server = std::thread::spawn(move || {
        let mut sent = Vec::new();
        for _ in 0..2 {
            let request = origin.recv_timeout(LOCAL_WAIT).unwrap().expect("no request at origin");
            sent.push(
                request
                    .headers()
                    .iter()
                    .filter(|h| ["Cookie", "Authorization", "Referer"].iter().any(|name| h.field.equiv(*name)))
                    .map(|h| h.field.to_string())
                    .collect::<Vec<_>>(),
            );
            let response = tiny_http::Response::from_string("a{}")
                .with_header(tiny_http::Header::from_bytes("Set-Cookie", "session=1; Path=/").unwrap())
                .with_header(tiny_http::Header::from_bytes("Content-Type", "text/css").unwrap());
            request.respond(response).unwrap();
        }
        sent
    });
    block_on(async {
        for _ in 0..2 {
            let response = request_on(webpki_transport().unwrap(), &url, &[], "Aphrodite/test", "text/css")
                .unwrap()
                .timeout(LOCAL_WAIT)
                .send()
                .await
                .unwrap();
            assert!(response.headers().contains_key(header::SET_COOKIE));
        }
    });
    assert_eq!(server.join().unwrap(), [Vec::<String>::new(), Vec::new()], "no cookie, sign-in or referrer went out");
}

// ── One operation: one deadline, its request and byte budgets, four requests at once ──

fn css_hops(script: &mut Script, count: usize) {
    for _ in 0..count {
        script.answer("cdn.example", &[PUBLIC]);
        script.hop("https://cdn.example/a.css", &[PUBLIC], typed("text/css", b"a{}"));
    }
}

fn run(op: &Operation, script: &mut Script, url: &str, want: Want) -> Result<Got, Refusal> {
    block_on(op.take(script, url, want))
}

#[test]
fn a_reading_takes_one_page_and_twelve_stylesheets_and_never_a_file() {
    let op = Operation::new(Purpose::Read, Instant::now());
    let mut script = Script::default();
    script.answer("page.example", &[PUBLIC]);
    script.hop(PAGE, &[PUBLIC], typed("text/html", b"<p>"));
    css_hops(&mut script, 12);
    assert!(run(&op, &mut script, PAGE, Want::Page).is_ok());
    for _ in 0..12 {
        assert!(run(&op, &mut script, "https://cdn.example/a.css", Want::Style).is_ok());
    }
    assert!(script.dns.is_empty() && script.requests.is_empty());
    // Past the budget nothing is looked up: the script has no answer left to give.
    assert_eq!(run(&op, &mut script, "https://cdn.example/a.css", Want::Style).err(), Some(Refusal::RequestLimit));
    assert_eq!(run(&op, &mut script, PAGE, Want::Page).err(), Some(Refusal::RequestLimit), "one page per operation");
    assert_eq!(run(&op, &mut script, "https://cdn.example/a.png", Want::File).err(), Some(Refusal::NotInReading));
}

#[test]
fn bringing_a_page_in_takes_at_most_sixty_pictures_and_fonts() {
    let op = Operation::new(Purpose::Bring, Instant::now());
    let mut script = Script::default();
    let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
    for _ in 0..60 {
        script.answer("cdn.example", &[PUBLIC]);
        script.hop("https://cdn.example/a", &[PUBLIC], typed("image/png", png));
    }
    for _ in 0..60 {
        assert_eq!(run(&op, &mut script, "https://cdn.example/a", Want::File).unwrap().mime, "image/png");
    }
    assert_eq!(run(&op, &mut script, "https://cdn.example/a", Want::File).err(), Some(Refusal::RequestLimit));
}

#[test]
fn bytes_past_the_operation_s_total_refuse_that_resource_and_keep_nothing() {
    let op = Operation::new(Purpose::Read, Instant::now());
    let mut script = Script::default();
    script.answer("page.example", &[PUBLIC]);
    script.hop(PAGE, &[PUBLIC], typed("text/html", &vec![b'a'; 4 << 20]));
    assert!(run(&op, &mut script, PAGE, Want::Page).is_ok());
    script.answer("cdn.example", &[PUBLIC]);
    script.hop("https://cdn.example/a.css", &[PUBLIC], typed("text/css", &vec![b'a'; 3 << 20]));
    assert_eq!(run(&op, &mut script, "https://cdn.example/a.css", Want::Style).err(), Some(Refusal::ByteLimit));
    script.answer("cdn.example", &[PUBLIC]);
    script.hop("https://cdn.example/a.css", &[PUBLIC], typed("text/css", &vec![b'a'; 2 << 20]));
    assert_eq!(
        run(&op, &mut script, "https://cdn.example/a.css", Want::Style).unwrap().bytes.len(),
        2 << 20,
        "the refused sheet charged nothing, so what is left still fits"
    );
}

#[test]
fn an_address_is_refused_with_its_code_before_any_request() {
    let op = Operation::new(Purpose::Read, Instant::now());
    for (address, code) in [
        ("http://page.example/", Refusal::HttpsOnly),
        ("page.example", Refusal::HttpsOnly),
        ("https://page.example:444/", Refusal::HasPort),
        ("https://a@page.example/", Refusal::HasCredentials),
        ("https://studio.internal/", Refusal::LocalName),
        ("https://[::1]/", Refusal::NotPublic),
    ] {
        assert_eq!(run(&op, &mut Script::default(), address, Want::Page).err(), Some(code), "{address}");
    }
    let long = format!("https://page.example/{}", "a".repeat(2000));
    assert_eq!(run(&op, &mut Script::default(), &long, Want::Page).err(), Some(Refusal::TooLong));
}

#[test]
fn one_deadline_covers_every_request_of_an_operation() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .start_paused(true)
        .build()
        .unwrap();
    runtime.block_on(async {
        for (purpose, budget) in [(Purpose::Read, 30), (Purpose::Bring, 60)] {
            let start = Instant::now();
            let op = Operation::new(purpose, start);
            let delay = Duration::from_secs(budget / 3 * 2);
            let mut script = Script { dns_delay: delay, ..Default::default() };
            script.answer("page.example", &[PUBLIC]);
            script.hop(PAGE, &[PUBLIC], typed("text/html", b"<p>"));
            assert!(op.take(&mut script, PAGE, Want::Page).await.is_ok(), "the page fits");
            // The second lookup alone would fit an operation of its own, but not what is left of this one.
            script.answer("cdn.example", &[PUBLIC]);
            assert_eq!(
                op.take(&mut script, "https://cdn.example/a.css", Want::Style).await.err(),
                Some(Refusal::TimedOut)
            );
            assert_eq!(Instant::now() - start, Duration::from_secs(budget));
            assert!(script.dns.is_empty());
        }
    });
}

// Counts the requests that are on the wire at the same moment.
struct Slow(std::sync::Arc<(std::sync::atomic::AtomicUsize, std::sync::atomic::AtomicUsize)>);

impl Network for Slow {
    async fn resolve(&mut self, _: &str) -> Result<Vec<SocketAddr>, LookupError> {
        Ok(sockets(&[PUBLIC]))
    }

    async fn get(&mut self, _: &Url, _: &[SocketAddr], _: &str) -> Result<reqwest::Response, LookupError> {
        use std::sync::atomic::Ordering::SeqCst;
        let now = self.0 .0.fetch_add(1, SeqCst) + 1;
        self.0 .1.fetch_max(now, SeqCst);
        tokio::time::sleep(Duration::from_secs(1)).await;
        self.0 .0.fetch_sub(1, SeqCst);
        Ok(typed("text/css", b"a{}").into())
    }
}

#[test]
fn at_most_four_requests_of_an_operation_are_on_the_wire_at_once() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .start_paused(true)
        .build()
        .unwrap();
    runtime.block_on(async {
        let op = std::sync::Arc::new(Operation::new(Purpose::Read, Instant::now()));
        let flight = std::sync::Arc::new(Default::default());
        let tasks: Vec<_> = (0..9)
            .map(|_| {
                let (op, flight) = (op.clone(), std::sync::Arc::clone(&flight));
                tokio::spawn(async move { op.take(&mut Slow(flight), "https://cdn.example/a.css", Want::Style).await })
            })
            .collect();
        for task in tasks {
            assert!(task.await.unwrap().is_ok());
        }
        let flight: &(std::sync::atomic::AtomicUsize, std::sync::atomic::AtomicUsize) = &flight;
        assert_eq!(flight.1.load(std::sync::atomic::Ordering::SeqCst), 4);
    });
}

// ── Fix 1: no DNS after the deadline, five redirects per resource, and a body of unknown length charged as it arrives ──

#[test]
fn no_lookup_starts_after_the_operation_s_deadline() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .start_paused(true)
        .build()
        .unwrap();
    runtime.block_on(async {
        // Between requests: the page uses the whole budget, and the next request asks DNS nothing.
        let op = Operation::new(Purpose::Read, Instant::now());
        let mut script = Script { dns_delay: Duration::from_secs(30), ..Default::default() };
        script.answer("page.example", &[PUBLIC]);
        assert_eq!(op.take(&mut script, PAGE, Want::Page).await.err(), Some(Refusal::TimedOut));
        script.answer("cdn.example", &[PUBLIC]);
        script.dns_delay = Duration::ZERO;
        assert_eq!(op.take(&mut script, "https://cdn.example/a.css", Want::Style).await.err(), Some(Refusal::TimedOut));
        assert_eq!(script.dns.len(), 1, "the lookup for cdn.example was never made");
        // Between hops: a redirect that arrives exactly at the deadline is not followed to a new lookup.
        let op = Operation::new(Purpose::Read, Instant::now());
        let mut script = Script { get_delay: Duration::from_secs(30), ..Default::default() };
        script.answer("page.example", &[PUBLIC]);
        script.hop(PAGE, &[PUBLIC], redirect("https://next.example/"));
        script.answer("next.example", &[OTHER]);
        assert_eq!(op.take(&mut script, PAGE, Want::Page).await.err(), Some(Refusal::TimedOut));
        assert_eq!(script.dns.len(), 1, "the lookup for next.example was never made");
    });
}

#[test]
fn one_resource_follows_at_most_five_redirects_and_counts_once() {
    for (redirects, expected) in [(5, Ok(())), (6, Err(Refusal::TooManyRedirects))] {
        let op = Operation::new(Purpose::Read, Instant::now());
        let mut script = Script::default();
        for _ in 0..redirects.min(MAX_REDIRECTS + 1) {
            script.answer("cdn.example", &[PUBLIC]);
            script.hop("https://cdn.example/a.css", &[PUBLIC], redirect("/a.css"));
        }
        if redirects <= MAX_REDIRECTS {
            script.answer("cdn.example", &[PUBLIC]);
            script.hop("https://cdn.example/a.css", &[PUBLIC], typed("text/css", b"a{}"));
        }
        assert_eq!(run(&op, &mut script, "https://cdn.example/a.css", Want::Style).map(|_| ()), expected, "{redirects}");
        assert!(script.dns.is_empty() && script.requests.is_empty(), "no seventh request");
        // However many hops it took, it was one of the twelve stylesheets.
        css_hops(&mut script, 11);
        for _ in 0..11 {
            assert!(run(&op, &mut script, "https://cdn.example/a.css", Want::Style).is_ok());
        }
        assert_eq!(run(&op, &mut script, "https://cdn.example/a.css", Want::Style).err(), Some(Refusal::RequestLimit));
    }
}

// The production request on a plaintext loopback transport, for whatever address the hop loop asks for.
struct Loopback(Url);

impl Network for Loopback {
    async fn resolve(&mut self, _: &str) -> Result<Vec<SocketAddr>, LookupError> {
        Ok(sockets(&[PUBLIC]))
    }

    async fn get(&mut self, _: &Url, _: &[SocketAddr], accept: &str) -> Result<reqwest::Response, LookupError> {
        request_on(webpki_transport()?, &self.0, &[], "Aphrodite/test", accept)?
            .timeout(LOCAL_WAIT)
            .send()
            .await
            .map_err(|_| LookupError::Unavailable)
    }
}

fn chunked_server(body: Vec<u8>) -> (Url, std::thread::JoinHandle<()>) {
    let origin = tiny_http::Server::http("127.0.0.1:0").unwrap();
    let url = Url::parse(&format!("http://{}/", origin.server_addr())).unwrap();
    let server = std::thread::spawn(move || {
        let request = origin.recv_timeout(LOCAL_WAIT).unwrap().expect("no request at origin");
        // No length given, so the body goes out chunked and the reader never knows its size in advance.
        let response = tiny_http::Response::new(
            tiny_http::StatusCode(200),
            vec![tiny_http::Header::from_bytes("Content-Type", "text/css").unwrap()],
            std::io::Cursor::new(body),
            None,
            None,
        );
        // The reader may stop mid-body; the server's write then fails, and that is the point.
        let _ = request.respond(response);
    });
    (url, server)
}

#[test]
fn a_body_of_unknown_length_is_charged_as_it_arrives() {
    let body = vec![b'a'; 200_000];
    let (url, server) = chunked_server(body.clone());
    let charged = std::sync::atomic::AtomicUsize::new(0);
    let got = block_on(take(&mut Loopback(url), Url::parse("https://cdn.example/a.css").unwrap(), Want::Style, TEXT_BYTES, &|n| {
        charged.fetch_add(n, std::sync::atomic::Ordering::SeqCst);
        true
    }, None))
    .unwrap();
    server.join().unwrap();
    assert_eq!(got.bytes, body);
    assert_eq!(charged.into_inner(), body.len(), "every byte was charged, with no length declared");

    let (url, server) = chunked_server(body.clone());
    let left = std::sync::atomic::AtomicUsize::new(150_000);
    let result = block_on(take(&mut Loopback(url), Url::parse("https://cdn.example/a.css").unwrap(), Want::Style, TEXT_BYTES, &|n| {
        let mut room = left.load(std::sync::atomic::Ordering::SeqCst);
        if n > room { return false; }
        room -= n;
        left.store(room, std::sync::atomic::Ordering::SeqCst);
        true
    }, None));
    server.join().unwrap();
    assert_eq!(result.err(), Some(Refusal::ByteLimit), "past the operation's bytes, mid-body");
}

// ── Second batch: each limit held at its number, so changing the number turns a test red ──

#[test]
fn a_request_reaches_the_wire_with_only_what_a_lookup_needs() {
    let origin = tiny_http::Server::http("127.0.0.1:0").unwrap();
    let url = Url::parse(&format!("http://{}/", origin.server_addr())).unwrap();
    let server = std::thread::spawn(move || {
        let request = origin.recv_timeout(LOCAL_WAIT).unwrap().expect("no request at origin");
        let mut names: Vec<String> = request.headers().iter().map(|h| h.field.to_string().to_ascii_lowercase()).collect();
        names.sort();
        request.respond(tiny_http::Response::from_string("a{}")).unwrap();
        names
    });
    block_on(async {
        request_on(webpki_transport().unwrap(), &url, &[], "Aphrodite/test", "text/css").unwrap().timeout(LOCAL_WAIT).send().await.unwrap();
    });
    assert_eq!(server.join().unwrap(), ["accept", "accept-encoding", "host", "user-agent"]);
}

#[test]
fn a_body_of_unknown_length_past_six_million_bytes_is_refused_rather_than_cut() {
    for (size, whole) in [(6_000_000, true), (6_000_001, false)] {
        let op = Operation::new(Purpose::Bring, Instant::now());
        let (url, server) = chunked_server(vec![b'a'; size]);
        let result = block_on(op.take(&mut Loopback(url), "https://cdn.example/a.css", Want::Style));
        server.join().unwrap();
        if whole {
            assert_eq!(result.unwrap().bytes.len(), size, "a sheet of 6,000,000 bytes comes whole");
        } else {
            assert_eq!(result.err(), Some(Refusal::TooLarge), "with no length given, the cap is kept as the body arrives");
        }
    }
}

#[test]
fn bringing_a_page_in_holds_eight_mebibytes_a_file_and_forty_in_all() {
    let png = |size: usize| {
        let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        bytes.resize(size, 0);
        typed("image/png", &bytes)
    };
    let op = Operation::new(Purpose::Bring, Instant::now());
    let mut script = Script::default();
    script.answer("cdn.example", &[PUBLIC]);
    script.hop("https://cdn.example/a", &[PUBLIC], png((8 << 20) + 1));
    assert_eq!(run(&op, &mut script, "https://cdn.example/a", Want::File).err(), Some(Refusal::TooLarge), "one byte past 8 MiB");
    for _ in 0..5 {
        script.answer("cdn.example", &[PUBLIC]);
        script.hop("https://cdn.example/a", &[PUBLIC], png(8 << 20));
        assert_eq!(run(&op, &mut script, "https://cdn.example/a", Want::File).unwrap().bytes.len(), 8 << 20);
    }
    script.answer("cdn.example", &[PUBLIC]);
    script.hop("https://cdn.example/a", &[PUBLIC], png(16));
    assert_eq!(run(&op, &mut script, "https://cdn.example/a", Want::File).err(), Some(Refusal::ByteLimit), "40 MiB in all, and not a byte more");
}

#[test]
fn bringing_a_page_in_takes_twelve_stylesheets_as_a_reading_does() {
    let op = Operation::new(Purpose::Bring, Instant::now());
    let mut script = Script::default();
    css_hops(&mut script, 12);
    for _ in 0..12 {
        assert!(run(&op, &mut script, "https://cdn.example/a.css", Want::Style).is_ok());
    }
    assert_eq!(run(&op, &mut script, "https://cdn.example/a.css", Want::Style).err(), Some(Refusal::RequestLimit));
}
