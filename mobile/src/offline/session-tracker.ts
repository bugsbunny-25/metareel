/**
 * Decides whether a sign-in is a new session, whose outbox flush is forced:
 * any sign-in after a sign-out this process saw (including the one at a cold
 * launch whose saved session had expired), or a switch to another account.
 * A launch that restores a valid session is not one: its flush keeps the
 * queue's backoff.
 */
export class SessionTracker {
  private seenOwner: string | null = null;
  private signedOutSince = false;

  signedOut() {
    this.signedOutSince = true;
  }

  /** Records owner as signed in; true when this is a new session. */
  signedIn(owner: string): boolean {
    const isNew = this.signedOutSince || (this.seenOwner !== null && this.seenOwner !== owner);
    this.seenOwner = owner;
    this.signedOutSince = false;
    return isNew;
  }
}
