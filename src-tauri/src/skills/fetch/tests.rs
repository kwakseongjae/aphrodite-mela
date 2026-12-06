use super::*;
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;

fn loopback(response: String, limit: usize) -> Result<Reply> {
    exchange(limit, Duration::from_secs(3), |mut stream| {
        stream.write_all(response.as_bytes()).unwrap()
    })
}
fn exchange(limit: usize, budget: Duration, serve: impl FnOnce(TcpStream)) -> Result<Reply> {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    // A named origin exercises proxy selection even on hosts that bypass localhost.
    let url = Url::parse(&format!("http://skill.test:{}/sample", addr.port())).unwrap();
    let client = Github::builder()?
        .https_only(false)
        .resolve("skill.test", addr)
        .build()
        .unwrap();
    thread::scope(|scope| {
        let request = scope.spawn(|| Github(client).request(&url, limit, Instant::now() + budget));
        listener.set_nonblocking(true).unwrap();
        let (stream, _) = loop {
            match listener.accept() {
                Ok(conn) => break conn,
                Err(e) if e.kind() == ErrorKind::WouldBlock && !request.is_finished() => {
                    thread::sleep(Duration::from_millis(2))
                }
                other => panic!("origin did not receive the request: {other:?}"),
            }
        };
        stream.set_nonblocking(false).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let mut headers = BufReader::new(&stream);
        let mut line = String::new();
        loop {
            line.clear();
            assert!(headers.read_line(&mut line).unwrap() > 0);
            if line == "\r\n" {
                break;
            }
        }
        serve(stream);
        request.join().unwrap()
    })
}

#[test]
fn github_returns_redirects_and_never_connects_to_the_target() {
    let target = TcpListener::bind("127.0.0.1:0").unwrap();
    let location = format!("http://{}/next", target.local_addr().unwrap());
    let response = format!(
        "HTTP/1.1 301 Moved Permanently\r\nLocation: {location}\r\nContent-Length: 0\r\n\r\n"
    );
    let reply = loopback(response, 0);
    target.set_nonblocking(true).unwrap();
    assert!(matches!(target.accept(), Err(e) if e.kind() == ErrorKind::WouldBlock));
    assert!(matches!(reply.unwrap(), Reply::Redirect(s) if s == location));
}

#[test]
fn environment_proxies_receive_no_connection() {
    let proxy = TcpListener::bind("127.0.0.1:0").unwrap();
    let test = concat!(
        module_path!(),
        "::github_returns_redirects_and_never_connects_to_the_target"
    );
    let proxy_url = format!("http://{}", proxy.local_addr().unwrap());
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", test.split_once("::").unwrap().1, "--nocapture"])
        .env("HTTP_PROXY", &proxy_url)
        .env("http_proxy", &proxy_url)
        .env("HTTPS_PROXY", &proxy_url)
        .env("https_proxy", &proxy_url)
        .env_remove("NO_PROXY")
        .env_remove("no_proxy")
        .output()
        .unwrap();
    proxy.set_nonblocking(true).unwrap();
    assert!(matches!(proxy.accept(), Err(e) if e.kind() == ErrorKind::WouldBlock));
    assert!(
        output.status.success() && String::from_utf8_lossy(&output.stdout).contains("1 passed;"),
        "{output:?}"
    );
}

#[test]
fn github_refuses_plain_http_before_connecting() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = Url::parse(&format!("http://{}/prompt", listener.local_addr().unwrap())).unwrap();
    let mut client = Github::new().unwrap();
    let result = client.request(&url, 8, Instant::now() + Duration::from_secs(2));
    listener.set_nonblocking(true).unwrap();
    assert!(matches!(listener.accept(), Err(e) if e.kind() == ErrorKind::WouldBlock));
    assert_eq!(result.unwrap_err()[0].code, "network");
}
#[test]
fn github_checks_status_declared_size_and_streamed_bytes() {
    for (response, code) in [
        ("404 Not Found\r\nContent-Length: 0\r\n\r\n", "network"),
        ("302 Found\r\nContent-Length: 0\r\n\r\n", "network"),
        ("200 OK\r\nContent-Length: 8\r\n\r\n", "response_limit"),
        (
            "200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nab\r\n2\r\ncd\r\n0\r\n\r\n",
            "response_limit",
        ),
    ] {
        assert_eq!(
            loopback(format!("HTTP/1.1 {response}"), 3).unwrap_err()[0].code,
            code
        );
    }
    let bytes = loopback("HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nabc".into(), 3).unwrap();
    assert!(matches!(bytes, Reply::Bytes(b) if b == b"abc"));
}

#[test]
fn the_install_deadline_interrupts_an_inflight_response_body() {
    let result = exchange(8, Duration::from_millis(350), |mut stream| {
        stream
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 8\r\n\r\na")
            .unwrap();
        // Leave seven bytes outstanding. The client's deadline must close the socket.
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        assert_eq!(stream.read(&mut [0]).unwrap(), 0);
    });
    assert_eq!(result.unwrap_err()[0].code, "deadline");
}
