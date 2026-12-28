/** The eight recovery codes as a person keeps them. Made in the browser that shows them, and sent nowhere. */
export const recoveryText = (codes: string[]) => `Splashz recovery codes\nEach one signs you in once, when you have none of your devices.\n\n${codes.join('\n')}\n`;

export function downloadRecovery(codes: string[]): void {
  const url = window.URL.createObjectURL(new Blob([recoveryText(codes)], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'splashz-recovery-codes.txt';
  a.click();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}
