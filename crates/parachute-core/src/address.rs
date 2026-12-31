//! Parachute rules AI-3 and AI-8: which AI server addresses are allowed, and which need no key.

/// Where an AI server is, as far as the rules care.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    /// This computer. Nothing leaves it, so no key is needed and plain HTTP is fine.
    ThisComputer,
    /// A private network address or a `.local` device name, over plain HTTP. Allowed with a warning.
    LocalNetwork,
    /// Anywhere, over HTTPS.
    Encrypted,
}

/// Says where `address` is, or why Parachute won't use it.
pub fn place(address: &str) -> Result<Place, &'static str> {
    const SHAPE: &str = "Enter an address like https://gateway.example.com/v1 without a password, a query or a fragment.";
    const NEEDS_HTTPS: &str =
        "Use an address that starts with https://. Without it, only servers on your own network are allowed.";
    let address = address.trim();
    let lower = address.to_ascii_lowercase();
    let typed_fully = ["http://", "https://"].iter().any(|scheme| {
        lower.strip_prefix(scheme).is_some_and(|rest| !rest.is_empty() && !rest.starts_with('/'))
    });
    if !typed_fully || address.contains(|c: char| c.is_whitespace() || c.is_control() || "\\?#".contains(c)) {
        return Err(SHAPE);
    }
    let url = url::Url::parse(address).map_err(|_| SHAPE)?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err(SHAPE);
    }
    use std::net::{Ipv4Addr, Ipv6Addr};
    let (this_computer, private) = match url.host().ok_or(SHAPE)? {
        url::Host::Domain(name) => (
            name == "localhost",
            // A `.local` name is answered by a device on the same network, never by public DNS.
            name.strip_suffix(".local").is_some_and(|device| {
                !device.is_empty() && device.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            }),
        ),
        url::Host::Ipv4(ip) => (ip == Ipv4Addr::LOCALHOST, ip.is_private()),
        // fc00::/7 and fe80::/10.
        url::Host::Ipv6(ip) => (
            ip == Ipv6Addr::LOCALHOST,
            (ip.segments()[0] & 0xfe00) == 0xfc00 || (ip.segments()[0] & 0xffc0) == 0xfe80,
        ),
    };
    match (this_computer, url.scheme() == "https", private) {
        (true, _, _) => Ok(Place::ThisComputer),
        (false, true, _) => Ok(Place::Encrypted),
        (false, false, true) => Ok(Place::LocalNetwork),
        (false, false, false) => Err(NEEDS_HTTPS),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn this_computer_needs_no_key_and_may_use_plain_http() {
        for address in [
            "http://127.0.0.1:11434/v1",
            "http://localhost:1234/v1",
            "http://LOCALHOST:1234",
            "http://[::1]:8080/v1",
            "https://localhost:8443/v1",
            // Odd spellings are judged by where the request really goes: all three are 127.0.0.1.
            "http://2130706433/v1",
            "http://0x7f.0.0.1/v1",
            "http://0177.0.0.1/v1",
        ] {
            assert_eq!(place(address), Ok(Place::ThisComputer), "{address}");
        }
    }

    #[test]
    fn a_name_that_only_looks_like_this_computer_is_not() {
        for address in [
            "http://localhost.example.com/v1",
            "http://127.0.0.1.example.com/v1",
            "http://example.com/127.0.0.1",
            "http://user@example.com:80@127.0.0.1.example.com/v1",
            "http://localhost@example.com/v1",
            "http://127.9.9.9/v1",
            "http://[::ffff:127.0.0.1]/v1",
            "http://0.0.0.0:8080/v1",
        ] {
            assert_ne!(place(address), Ok(Place::ThisComputer), "{address}");
        }
    }

    #[test]
    fn the_private_network_works_over_plain_http_with_a_warning() {
        for address in [
            "http://192.168.1.20:11434/v1",
            "http://10.0.0.5/v1",
            "http://172.16.0.9:8000/v1",
            "http://172.31.255.1/v1",
            "http://studio.local:1234/v1",
            "http://[fd12:3456::1]:8000/v1",
            "http://[fe80::1]/v1",
        ] {
            assert_eq!(place(address), Ok(Place::LocalNetwork), "{address}");
        }
    }

    #[test]
    fn every_other_name_needs_https() {
        for address in [
            "http://api.example.com/v1",
            "http://172.32.0.1/v1",
            "http://8.8.8.8/v1",
            "http://192.169.1.1/v1",
            "http://studio.local.example.com/v1",
            "http://intranet/v1",
            // The address cloud machines answer on with their own credentials.
            "http://169.254.169.254/latest",
            "http://[fd::1]/v1",
        ] {
            assert!(place(address).is_err(), "{address}");
        }
        assert_eq!(place("https://api.prod.collectiviq.ai/v1"), Ok(Place::Encrypted));
        assert_eq!(place("https://192.168.1.20/v1"), Ok(Place::Encrypted), "HTTPS is fine anywhere");
    }

    #[test]
    fn an_address_with_a_password_or_no_host_is_refused() {
        for address in [
            "",
            "localhost:1234",
            "ftp://127.0.0.1/v1",
            "file:///etc/passwd",
            "http://",
            "http://user:pass@127.0.0.1/v1",
            "https://key@api.example.com/v1",
            "http://127.0.0.1:notaport/v1",
            "http://127.0.0.1/v1 extra",
            "http://127.0.0.1/v1?key=1",
            "http://127.0.0.1/v1#part",
            "http://127.0.0.1\\@example.com/v1",
            "http:/127.0.0.1/v1",
            "http://127.0.0.1/v1\nHost: evil",
        ] {
            assert!(place(address).is_err(), "{address:?}");
        }
    }
}
