import { createHmac } from 'node:crypto';
import type { EncodedValue } from './codec.js';

const EMAIL_FIELDS = new Set([
  'email',
  'emailaddress',
  'customeremail',
  'useremail',
  'contactemail',
]);
const PHONE_FIELDS = new Set([
  'phone',
  'phonenumber',
  'mobile',
  'mobilenumber',
  'contactphone',
  'whatsapp',
]);
const NAME_FIELDS = new Set([
  'displayname',
  'firstname',
  'lastname',
  'fullname',
  'customername',
  'membername',
  'actorname',
  'manager',
]);
const ADDRESS_FIELDS = new Set([
  'address',
  'addressline1',
  'addressline2',
  'street',
  'location',
]);
const SECRET_FIELDS = new Set([
  'password',
  'passwordhash',
  'salt',
  'token',
  'accesstoken',
  'refreshtoken',
  'apikey',
  'secret',
  'credential',
]);
const NOTE_FIELDS = new Set([
  'notes',
  'note',
  'comment',
  'comments',
  'remarks',
  'summary',
]);
const PHOTO_FIELDS = new Set([
  'photourl',
  'photo',
  'avatar',
  'avatarurl',
  'image',
  'logourl',
]);

function normalizeField(field: string): string {
  return field.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
}

function digest(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value).digest('hex');
}

export function sanitizeEmail(secret: string, value: string): string {
  return `user-${digest(secret, value.toLowerCase()).slice(0, 16)}@example.invalid`;
}

export function sanitizePhone(secret: string, value: string): string {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, '');
  const hashDigits = digest(secret, trimmed).replace(/[a-f]/g, '1');
  if (trimmed.startsWith('+') && digits.length >= 10 && digits.length <= 15) {
    return `+1${hashDigits.slice(0, 10)}`;
  }
  if (digits.length === 10) {
    return `9${hashDigits.slice(0, 9)}`;
  }
  return `invalid-${digits.length}-${hashDigits.slice(0, 6)}`;
}

export function sanitizeName(secret: string, value: string): string {
  return `Member ${digest(secret, value).slice(0, 8)}`;
}

export function sanitizeScalar(
  secret: string,
  field: string,
  value: string
): string {
  const key = normalizeField(field);
  if (EMAIL_FIELDS.has(key) || value.includes('@')) {
    return sanitizeEmail(secret, value);
  }
  if (PHONE_FIELDS.has(key)) {
    return sanitizePhone(secret, value);
  }
  if (NAME_FIELDS.has(key)) {
    return sanitizeName(secret, value);
  }
  if (ADDRESS_FIELDS.has(key) || NOTE_FIELDS.has(key) || PHOTO_FIELDS.has(key)) {
    return `redacted-${digest(secret, value).slice(0, 12)}`;
  }
  if (SECRET_FIELDS.has(key)) {
    return 'redacted-secret';
  }
  return value;
}

export function sanitizeEncoded(
  secret: string,
  value: EncodedValue,
  field = '',
  collectionPath = ''
): EncodedValue {
  if (typeof value === 'string') {
    const key = normalizeField(field);
    if (key === 'name' && collectionPath === 'customers') {
      return sanitizeName(secret, value);
    }
    return sanitizeScalar(secret, field, value);
  }
  if (Array.isArray(value)) {
    return value.map((entry) =>
      sanitizeEncoded(secret, entry, field, collectionPath)
    );
  }
  if (value && typeof value === 'object' && !('__type' in value)) {
    const sanitized: { [key: string]: EncodedValue } = {};
    for (const [key, entry] of Object.entries(value)) {
      sanitized[key] = sanitizeEncoded(secret, entry, key, collectionPath);
    }
    return sanitized;
  }
  return value;
}
