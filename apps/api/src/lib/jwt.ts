import jwt from 'jsonwebtoken'
import { env } from './env.js'
import type { Role } from '../../generated/prisma/enums.js'

export interface AccessTokenPayload {
  sub: string
  role: Role
}

export function signAccessToken(payload: AccessTokenPayload) {
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  })
}

export interface RefreshTokenPayload {
  sub: string
  /** "Lembrar de mim": ausente em tokens antigos (ver sessionPolicy.ts). */
  remember?: boolean
}

export function signRefreshToken(payload: { sub: string; remember: boolean }) {
  const expiresIn = payload.remember ? env.JWT_REFRESH_EXPIRES_IN : env.JWT_REFRESH_SESSION_EXPIRES_IN
  return jwt.sign(payload, env.JWT_REFRESH_SECRET, { expiresIn: expiresIn as jwt.SignOptions['expiresIn'] })
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  return jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  return jwt.verify(token, env.JWT_REFRESH_SECRET) as RefreshTokenPayload
}
