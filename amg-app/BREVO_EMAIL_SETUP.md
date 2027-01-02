# AMG transactional email setup (Render Free)

AMG transactional email uses Brevo's HTTPS API. This avoids Render Free's blocked outbound SMTP ports 465 and 587.

## Required Render environment variables

Set these on the `amg-app-1` Render service:
- `BREVO_API_KEY`: a private transactional API key.
- `BREVO_SENDER_EMAIL`: an address registered and verified in Brevo.
- `BREVO_SENDER_NAME`: `AMG Support`.
- `SUPPORT_EMAIL`: `amgappgh@gmail.com`.

Do not commit the API key or expose it in frontend code. Existing SMTP variables are no longer used for sending.

## Sender-domain note

A Gmail address may be added and verified as a sender, but AMG cannot authenticate Gmail's domain. For reliable branded delivery, use a domain AMG owns and publish Brevo's SPF/DKIM/DMARC records. Verify the actual From address and inbox placement with a test message.
