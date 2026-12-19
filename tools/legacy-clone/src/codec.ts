import {
  DocumentReference,
  GeoPoint,
  Timestamp,
} from 'firebase-admin/firestore';

export type EncodedValue =
  | null
  | boolean
  | number
  | string
  | EncodedValue[]
  | { [key: string]: EncodedValue }
  | { __type: 'timestamp'; seconds: number; nanoseconds: number }
  | { __type: 'geopoint'; latitude: number; longitude: number }
  | { __type: 'bytes'; base64: string }
  | { __type: 'ref'; path: string };

export function encodeValue(value: unknown): EncodedValue {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return value;
  }
  if (value instanceof Timestamp) {
    return {
      __type: 'timestamp',
      seconds: value.seconds,
      nanoseconds: value.nanoseconds,
    };
  }
  if (value instanceof GeoPoint) {
    return {
      __type: 'geopoint',
      latitude: value.latitude,
      longitude: value.longitude,
    };
  }
  if (value instanceof DocumentReference) {
    return { __type: 'ref', path: value.path };
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return { __type: 'bytes', base64: Buffer.from(value).toString('base64') };
  }
  if (Array.isArray(value)) {
    return value.map((entry) => encodeValue(entry));
  }
  if (typeof value === 'object') {
    const encoded: { [key: string]: EncodedValue } = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      encoded[key] = encodeValue(entry);
    }
    return encoded;
  }
  throw new Error(`Unsupported Firestore value type: ${typeof value}`);
}

export function decodeValue(
  value: EncodedValue,
  refFromPath: (path: string) => DocumentReference
): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => decodeValue(entry, refFromPath));
  }
  if ('__type' in value) {
    if (
      value.__type === 'timestamp' &&
      typeof value.seconds === 'number' &&
      typeof value.nanoseconds === 'number'
    ) {
      return new Timestamp(value.seconds, value.nanoseconds);
    }
    if (
      value.__type === 'geopoint' &&
      typeof value.latitude === 'number' &&
      typeof value.longitude === 'number'
    ) {
      return new GeoPoint(value.latitude, value.longitude);
    }
    if (value.__type === 'bytes' && typeof value.base64 === 'string') {
      return Buffer.from(value.base64, 'base64');
    }
    if (value.__type === 'ref' && typeof value.path === 'string') {
      return refFromPath(value.path);
    }
  }
  const decoded: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    decoded[key] = decodeValue(entry as EncodedValue, refFromPath);
  }
  return decoded;
}
