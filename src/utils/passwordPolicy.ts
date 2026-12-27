// Shared by the access forms and the Worker. Count Unicode code points after trimming.
export const MIN_PASSWORD_LENGTH = 8;

export function meetsPasswordMinimum(value: string): boolean {
  return Array.from(value.trim()).length >= MIN_PASSWORD_LENGTH;
}
