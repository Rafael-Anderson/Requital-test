// Same shape as lib/api's HttpError, for a test that replaces that module.
export class HttpErrorStub extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}
