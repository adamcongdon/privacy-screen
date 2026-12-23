/** Whether the LAN sign-in has ended. Kept apart from the main store so api.ts can set it. */
import { create } from 'zustand';

export const useSession = create<{ signedOut: boolean }>(() => ({ signedOut: false }));

export function noteResponse(status: number): void {
  // Only the LAN gate answers 401.
  const signedOut = status === 401;
  if (useSession.getState().signedOut !== signedOut) useSession.setState({ signedOut });
}
