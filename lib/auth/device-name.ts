/**
 * The name a device gets in the list of trusted devices: "Chrome on Windows". Read from what the browser says about
 * itself, so it is a help to recognise a device and proves nothing.
 */
import type { DeviceKind } from '../db/schema.ts';

const BROWSERS: Array<[RegExp, string]> = [
  [/\bEdg(?:e|A|iOS)?\//, 'Edge'],
  [/\bOPR\//, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/\b(?:Firefox|FxiOS)\//, 'Firefox'],
  [/\b(?:Chrome|CriOS)\//, 'Chrome'],
  [/Version\/[\d.]+.*Safari\//, 'Safari'],
];

const SYSTEMS: Array<[RegExp, string, DeviceKind]> = [
  [/iPhone/, 'iPhone', 'phone'],
  [/iPad/, 'iPad', 'tablet'],
  [/Android.*Mobile/, 'Android phone', 'phone'],
  [/Android/, 'Android tablet', 'tablet'],
  [/Windows/, 'Windows', 'computer'],
  [/CrOS/, 'Chromebook', 'computer'],
  [/Mac OS X|Macintosh/, 'Mac', 'computer'],
  [/Linux/, 'Linux', 'computer'],
];

export function deviceName(userAgent: string | null | undefined): { name: string; kind: DeviceKind } {
  const ua = (userAgent ?? '').slice(0, 500);
  const browser = BROWSERS.find(([test]) => test.test(ua))?.[1] ?? 'A browser';
  const system = SYSTEMS.find(([test]) => test.test(ua));
  return { name: system ? `${browser} on ${system[1]}` : browser, kind: system?.[2] ?? 'computer' };
}
