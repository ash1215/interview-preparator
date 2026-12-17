Build the in-memory cache that sits in front of a slow database.

It keeps a fixed number of entries and, when it is full, makes room by dropping the entry nobody has touched for the longest time. Many request threads share one cache.

Ask what you need to know, then design it.
