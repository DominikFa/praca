import bcrypt from 'bcrypt';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { HttpError, JwtUserPayload, QrTicketPayload } from '../types';
import { requireEnv, requirePositiveInt } from '../util/env';

export class AuthService {
  private readonly jwtSecret: string;
  private readonly qrSecret: string;
  private readonly jwtExpiresIn: string;
  private readonly dummyPasswordHash: string;
  private readonly saltRounds: number;

  constructor() {
    const jwtSecret = requireEnv('JWT_SECRET');
    const qrSecret = requireEnv('QR_SECRET');
    const jwtExpiresIn = requireEnv('JWT_EXPIRES_IN').trim();
    const saltRounds = requirePositiveInt('BCRYPT_SALT_ROUNDS');

    if (jwtSecret === qrSecret) {
      throw new Error('JWT_SECRET and QR_SECRET must be distinct values');
    }
    if (saltRounds < 4 || saltRounds > 31) {
      throw new Error('BCRYPT_SALT_ROUNDS must be between 4 and 31');
    }

    this.jwtSecret = jwtSecret;
    this.qrSecret = qrSecret;
    this.jwtExpiresIn = jwtExpiresIn;
    this.saltRounds = saltRounds;
    this.dummyPasswordHash = bcrypt.hashSync(
      crypto.randomBytes(32).toString('hex'),
      this.saltRounds
    );
  }

  getDummyPasswordHash(): string {
    return this.dummyPasswordHash;
  }

  async hashPassword(plainPassword: string): Promise<string> {
    return bcrypt.hash(plainPassword, this.saltRounds);
  }

  async comparePassword(plainPassword: string, passwordHash: string): Promise<boolean> {
    return bcrypt.compare(plainPassword, passwordHash);
  }

  signAccessToken(payload: JwtUserPayload): string {
    return jwt.sign(payload, this.jwtSecret, {
      algorithm: 'HS256',
      expiresIn: this.jwtExpiresIn as jwt.SignOptions['expiresIn'],
    });
  }

  verifyAccessToken(token: string): JwtUserPayload {
    try {
      const decoded = jwt.verify(token, this.jwtSecret, {
        algorithms: ['HS256'],
      }) as JwtUserPayload;
      if (
        !decoded ||
        typeof decoded.userId !== 'number' ||
        typeof decoded.login !== 'string' ||
        !decoded.role
      ) {
        throw new HttpError(401, 'Invalid token payload');
      }
      return decoded;
    } catch {
      throw new HttpError(401, 'Invalid or expired authentication token');
    }
  }

  signQrToken(payload: QrTicketPayload): string {
    return jwt.sign(payload, this.qrSecret, {
      algorithm: 'HS256',
    });
  }

  verifyQrToken(token: string): QrTicketPayload | null {
    try {
      const decoded = jwt.verify(token, this.qrSecret, {
        algorithms: ['HS256'],
      }) as QrTicketPayload;
      if (
        !decoded ||
        typeof decoded.ticketId !== 'number' ||
        typeof decoded.eventId !== 'number'
      ) {
        return null;
      }
      return decoded;
    } catch {
      return null;
    }
  }
}