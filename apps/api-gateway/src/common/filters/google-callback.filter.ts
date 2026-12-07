import { ArgumentsHost, Catch, ExceptionFilter, Logger } from '@nestjs/common';
import { toHttpException } from '../utils/rpc-error.util';

/** Error codes the website's login page knows how to show. */
const KNOWN_ERRORS = new Set(['auth_error_user_blocked']);

/**
 * The Google callback is opened by the browser, not by our frontend code, so a
 * JSON error would be shown to the user as raw text. Send them back to the
 * login page with an error code instead - for a blocked account, a cancelled
 * Google consent screen, or anything else that goes wrong.
 */
@Catch()
export class GoogleCallbackFilter implements ExceptionFilter {
  private readonly logger = new Logger(GoogleCallbackFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    const httpError = toHttpException(exception);
    const message = String(httpError.message);
    const code = KNOWN_ERRORS.has(message)
      ? message
      : 'auth_error_google_failed';

    if (code === 'auth_error_google_failed')
      this.logger.warn(`Google login failed: ${message}`);

    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    res.redirect(`${frontendUrl}/login?error=${encodeURIComponent(code)}`);
  }
}
