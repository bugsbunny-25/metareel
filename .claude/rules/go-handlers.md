---
paths:
  - "internal/handler/**"
---

Lessons from repeated bugs in the HTTP handlers. Each cites where it came from.

- An upload over the limit is a 413, also when it is chunked and has no Content-Length: the error
  then comes from reading the body, so check for both `MaxBytesError` and
  `ErrStatusRequestEntityTooLarge`, and test the chunked case. (#87, #89, #90)
- A 429 carries `Retry-After` and is `no-store`, and a refused sign-out keeps the session and its
  cookie. (#87, #89, #90)
