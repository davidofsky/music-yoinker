// Locks a username for a while after too many wrong passwords, to stop people from guessing them.
// Kept in memory only: a restart clears it.

const MAX_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;

class LoginLimiter {
  // Map username with object that contains counter and expiry
  private attempts = new Map<string, { count: number; expiresAt: number }>();

  // Navidrome ignores capital letters in usernames too.
  private key(username: string) { return username.toLowerCase(); }

  // Counts an attempt before the password is checked, or many at the same time would all get through.
  // Returns false when the username is locked.
  public start(username: string): boolean {
    const now = Date.now();
    for (const [key, { expiresAt }] of this.attempts) {
      if (expiresAt <= now) this.attempts.delete(key);
    }

    const count = this.attempts.get(this.key(username))?.count ?? 0;
    if (count >= MAX_ATTEMPTS) return false;
    this.attempts.set(this.key(username), { count: count + 1, expiresAt: now + LOCK_MS });
    return true;
  }

  public reset(username: string) {
    this.attempts.delete(this.key(username));
  }

  public undo(username: string) {
    const attempt = this.attempts.get(this.key(username));
    if (!attempt) return;
    attempt.count--;
    if (attempt.count === 0) this.reset(username);
  }
}

declare global {
  var loginLimiter: LoginLimiter;
}

global.loginLimiter ??= new LoginLimiter();

export default global.loginLimiter;