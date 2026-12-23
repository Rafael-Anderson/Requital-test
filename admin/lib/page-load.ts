// Full page loads, in one place so a test can watch them.
export const openPage = (path: string) => window.location.replace(path);
export const reloadPage = () => window.location.reload();
