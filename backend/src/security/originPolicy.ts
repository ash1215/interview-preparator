// Who may talk to this server (DESIGN §11). Browsers always send `Origin` on WebSocket
// handshakes, so a foreign page cannot open `/ws`. The Host check also blocks DNS rebinding:
// a page on evil.example that resolves to 127.0.0.1 still sends `Host: evil.example:<port>`.
import type { NextFunction, Request, Response } from 'express'
import { ApiError } from '../api/errors'

export interface OriginPolicy {
  readonly allowedOrigins: ReadonlySet<string>
  /** `host:port` pairs, lower-cased. */
  readonly allowedHosts: ReadonlySet<string>
}

/** Builds the policy from full origins such as `http://localhost:5002`. */
export function createOriginPolicy(origins: readonly string[]): OriginPolicy {
  const normalised = origins.map((o) => new URL(o).origin)
  return {
    allowedOrigins: new Set(normalised),
    allowedHosts: new Set(normalised.map((o) => new URL(o).host.toLowerCase())),
  }
}

export function isAllowedOrigin(policy: OriginPolicy, origin: string | undefined): boolean {
  return origin !== undefined && policy.allowedOrigins.has(origin)
}

export function isAllowedHost(policy: OriginPolicy, host: string | undefined): boolean {
  return host !== undefined && policy.allowedHosts.has(host.toLowerCase())
}

/** Rejects requests whose Host header is not one of ours. Applies to REST and the upgrade. */
export function hostGuard(policy: OriginPolicy) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!isAllowedHost(policy, req.headers.host)) {
      next(new ApiError(403, 'FORBIDDEN_ORIGIN', 'Host header is not allowed'))
      return
    }
    next()
  }
}
