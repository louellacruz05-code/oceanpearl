# OceanPearl

OceanPearl is an account registration app for Vercel. Users can sign in with a verified Gmail account or use a one-time code sent by email. New users provide their first and last names, a middle name or a declaration that they have none, and their birthdate. The admin dashboard at `/admin` shows verified members with completed profiles to allowlisted users signed in through Google.

## Production setup

1. Create a PostgreSQL database and run `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f schema.sql` against it. Use the provider's pooled connection URL in Vercel when available. Keep database access private.
2. Set `APP_URL` to the canonical HTTPS origin, such as `https://oceanpearl-one.vercel.app`, with no path. Sign-in, CAPTCHA, and form submission must use the same origin.
3. For the deployed Firebase flow, enable Google in Firebase Authentication, authorize the production hostname, and set FIREBASE_WEB_CONFIG to JSON containing only the web app apiKey, authDomain, projectId and appId. These are public settings. Never include private keys. For the standalone OAuth alternative, omit FIREBASE_WEB_CONFIG and create a Google OAuth **Web application** client. Add `APP_URL/api/google/callback` to its authorized redirect URIs, substituting your origin. Set the Google client ID and secret in Vercel. Allow the intended users in Google's consent settings. While the consent app is in testing, add test accounts there.
4. Register a Google reCAPTCHA v2 **“I’m not a robot” checkbox** for the same hostname. Set the site key and secret in Vercel. For local use configure a separate localhost key.
5. Verify a sending domain with Resend. Set a sending address on that domain and an API key with email-sending access. Use the format `OceanPearl <accounts@your-domain.example>` for `MAIL_FROM`.
6. Add the variables listed in `.env.example` to Vercel's **Production** environment. Use a strong value for `APP_SECRET` (for example, generate one with `openssl rand -base64 48`). Set `ADMIN_EMAILS` to a comma-separated list of Gmail addresses. Use ordinary Gmail addresses without dots or plus suffixes in this list, for example `sampleadmin@gmail.com`.
7. Redeploy OceanPearl. Test one Google sign-in, one email registration, and both an allowlisted and a regular account on `/admin`. Ensure your intended deployment address can be opened by the audience you want to register under Vercel's Deployment Protection settings.

Google sign-in requests basic OpenID profile information and verifies the ID token. The profile form allows users to confirm the Google-supplied first and last names and enter their birthdate and middle name. Email codes expire after 10 minutes and allow up to five guesses. The dashboard API checks the administrator's Google session and allowlist on every request.

## Appearance

The interface uses an ocean blue glass card, pearl highlights, a faceted sea-glass SVG background and a sliding welcome panel. On narrow screens the welcome panel and form stack vertically. Reduced-motion preferences turn off the decorative movement and transition. Google sign-in, email verification, profile completion and the admin dashboard use the same account APIs. The background is a local vector asset with no external image dependency. The Google robot check is visually blended with the ocean panel while retaining the real Google checkbox and verification flow.

## Local development

Use Node.js 24. Run `npm ci`, copy `.env.example` to `.env`, supply the appropriate local credentials, and initialize your development database with `schema.sql`. Then run `node --env-file=.env index.js` and open `http://localhost:3000`. Running `npm start` without provider configuration opens the registration UI in preview mode. Run `npm run check` for JavaScript syntax checks.

The bundled Google module can be rebuilt with `npm install --no-save @firebase/app@0.13.2 @firebase/auth@1.10.8 esbuild@0.25.12` then `npx esbuild sdk-entry.js --bundle --format=esm --minify --legal-comments=inline --outfile=public/google.js`.


## Training courses and certificates

Completed profiles open the learning dashboard. Two sample driving courses demonstrate enrollment, saved per-lesson progress, course completion and personalized PDF downloads. Samples contain placeholders rather than practical driving instruction. Sample certificates are marked as demonstrations and do not represent driving qualifications.

Admins can publish courses with 1–30 text lessons, archive or republish courses, and search learner progress with a completed-only filter. Archive sample courses when real content is ready. Published course content is preserved with its records. Publish a new course to replace training material.

The additive training migration is in training-schema.sql and is initialized transactionally on first authenticated training access. The database role needs permission to create these tables. Existing member records remain unchanged.

Certificates snapshot the learner’s complete registered name, course title, sample status and completion timestamp. PDF access is restricted to the learner and authorized admins. A unique certificate is issued once per learner per course after all lesson acknowledgements are saved. These sample courses use learner acknowledgement, with no quiz or attendance verification.

Printable certificates use an A4 landscape white-and-blue design with layered corner ribbons, a formal serif heading, a script-style registered name, an OceanPearl seal and blank authorized-signature lines. All fonts are embedded for printing. Great Vibes is used for names where its glyphs are supported, with DejaVu Sans as a fallback. Font licences are included in assets. Learner names, course titles, completion dates and certificate identifiers remain personalized from stored completion records. Samples remain labeled as demonstrations.

## Account settings

Signed-in members with complete profiles can open Settings from the course dashboard. They can edit their name and birthdate, preview their name for future certificates, view their verified email and current sign-in method, and download earned certificates. After saving a change, the next profile edit is available after seven days (168 hours). Initial registration and saves with the same values do not start the cooldown.

Previously issued certificates keep the original name until a correction is approved. Members can request a correction from My certificates at any time, including during a profile cooldown. Admins review requests under Certificate corrections and can approve or decline them. Approval updates the PDF with the same certificate ID and completion date. The training migration adds the cooldown timestamp and correction records to existing installations.
