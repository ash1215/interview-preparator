Build the request limiter for a public API.

Each client may only make so many requests in a rolling window of time. The service asks the limiter on every request, from many threads at once, and either serves or rejects the call.

Ask what you need to know, then design it.
