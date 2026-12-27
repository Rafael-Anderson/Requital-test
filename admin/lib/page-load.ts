// Full page loads, in one place so a test can watch them.
export const openPage = (path: string) => window.location.replace(path);
export const reloadPage = () => window.location.reload();
// To a page of somebody else (Stripe). Back brings the person here again.
export const leaveFor = (url: string) => window.location.assign(url);
