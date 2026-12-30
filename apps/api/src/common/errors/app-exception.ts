import { ErrorCode } from './error-code.enum';

// The structured payload every `Errors.*` factory passes as the first
// argument to its `HttpException` constructor. The filter reads these
// fields back via `exception.getResponse()` to populate the response
// envelope. Anything not present here gets a sensible default
// (status-derived `errorCode`, `details: null`).
export interface AppExceptionPayload {
  errorCode: ErrorCode;
  message: string;
  details?: unknown;
}
