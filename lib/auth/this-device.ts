/** Whether this browser is on a phone or tablet: there, "make it on my phone" is this device. Client only. */
export const onPhone = (): boolean => typeof navigator !== 'undefined' && (/iPhone|iPad|Android/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
