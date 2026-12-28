/**
 * What has to be on, on the phone or computer itself, for a passkey to come back after it is lost (Sky, 28 Dec 2026).
 * Shown wherever a person makes their own key.
 */
export default function ComesBack() {
  return (
    <details className="jd-sec-more">
      <summary>How to make sure it comes back</summary>
      <ul className="jd-sec-list">
        <li><strong>iPhone or Mac:</strong> open Settings and your name. Under Sign-In &amp; Security, turn on Two-Factor Authentication. Under iCloud, Passwords, turn on sync.</li>
        <li><strong>Android:</strong> keep a screen lock on, and save it to Google Password Manager.</li>
        <li><strong>Windows:</strong> Windows Hello may keep it on this computer only. Your phone, or Google Password Manager in Chrome, is safer.</li>
      </ul>
    </details>
  );
}
