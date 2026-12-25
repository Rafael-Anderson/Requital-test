// Where to go after signing in. Only a page of the customer's own account, so a
// link can never send someone who just typed a password to another site.
export function accountReturnPath(next: string | null | undefined): string {
  return next && /^\/account\/[a-z-]+(\?[a-z]+=\d+)?$/.test(next) ? next : "/account";
}
