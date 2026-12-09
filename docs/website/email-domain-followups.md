# quarterbackdev.com: email and domain follow-ups

Owner steps that follow the move to https://quarterbackdev.com and Resend sending from the domain
(senior, 2026-12-08: "Follow up on DMARC, reply routing and canonical/OG URLs separately").
Canonical/OG URLs are done in code on branch `site-canonical-domain`. The three items below are
dashboard/DNS work for the owner. Nothing here was changed by an agent: no DNS edits, no Cloudflare
or Resend API calls, no wrangler.

`<owner mailbox>` below means a mailbox the owner reads. Do not commit the real address.

## 1. DMARC on quarterbackdev.com

**What already exists (from the Resend domain setup):**

| Record | Purpose |
|---|---|
| `TXT resend._domainkey` | DKIM key. Resend signs with `d=quarterbackdev.com` |
| `MX send` and `TXT send` (`v=spf1 include:amazonses.com ~all`) | Return-Path / bounce domain `send.quarterbackdev.com`, and its SPF |

**Step 1: monitor.** In Cloudflare DNS for quarterbackdev.com, add:

```
Type: TXT
Name: _dmarc
Content: v=DMARC1; p=none; rua=mailto:<owner mailbox>
```

Resend recommends starting at `p=none`, which delivers everything and only reports failures, "before
moving to a stricter policy".

**Step 2: tighten.** Leave it at `p=none` for 2 to 4 weeks. Read the aggregate (rua) reports. When every
legitimate source passes, which today is only Resend, change the record to
`v=DMARC1; p=quarantine; rua=mailto:<owner mailbox>`. Failing mail then goes to spam. Consider `p=reject`
later. Resend: use quarantine or reject "only ... once you know your messages are delivering and fully
passing DMARC."

**Why Resend mail passes (alignment):** DMARC passes when SPF *or* DKIM passes and is aligned with the
From domain (`beta@quarterbackdev.com`):

- **DKIM:** the signature's `d=quarterbackdev.com` equals the From domain, so it aligns under both
  strict and relaxed mode. This is the main pass.
- **SPF:** SPF is checked on the Return-Path domain, `send.quarterbackdev.com`. That is a subdomain of
  the From domain, so it aligns only under **relaxed** alignment (same organizational domain). Relaxed
  is the default when `aspf` is omitted. Do **not** add `aspf=s` or `adkim=s`: strict SPF would make
  SPF fail alignment, leaving DKIM as the only path.

**Notes:**

- If `<owner mailbox>` is on another domain (for example a personal webmail address), some receivers
  only send reports when that domain publishes an external-destination authorization record (RFC 7489
  §7.1). Two ways around this: use an address on quarterbackdev.com, such as `dmarc@` forwarded by Email
  Routing (item 2), or use Cloudflare's DMARC Management, which supplies its own rua address.
- Only one `_dmarc` TXT record may exist. Edit it in place rather than adding a second one.

## 2. Reply routing

**Today:** the Worker sends each Resend email with `reply_to` set to `REPLY_TO`. When that variable is
unset, the default is the owner's personal address. The `List-Unsubscribe` mailto uses the same
address (`landing_page/_worker.js`, `sendResend`). Nothing receives mail *at* quarterbackdev.com yet.
The domain has no apex MX records.

**Option (recommended): Cloudflare Email Routing (inbound only, no extra cost).**

1. In the Cloudflare dashboard, open **Email Service > Email Routing** and choose **Onboard Domain**
   for quarterbackdev.com. Cloudflare adds the records it needs: **MX records on the apex**, an SPF TXT
   record and a DKIM TXT record for routing.
2. Under **Destination Addresses**, add `<owner mailbox>` and click the verification link Cloudflare
   emails to it.
3. Add a routing rule `hello@quarterbackdev.com` -> `<owner mailbox>`. Optionally add `dmarc@` -> the
   same address for item 1.
4. Set the Worker variable `REPLY_TO = "hello@quarterbackdev.com"` (dashboard variable or
   `wrangler.toml [vars]`) and deploy. Replies and unsubscribe requests then go to the domain address and
   are forwarded. The owner's personal address no longer appears in outgoing mail.
5. Send a test signup and reply to the welcome email. Confirm the reply arrives.

**No conflict with Resend:** Email Routing's MX and SPF records are on the **apex**
(`quarterbackdev.com`). Resend's sending records are on **`send.quarterbackdev.com`** (MX + SPF) and
`resend._domainkey` (DKIM). These are different names, so neither replaces the other. Resend's
Cloudflare guide uses a subdomain for exactly this reason, to "avoid conflicts with your existing MX
records". Email Routing receives and forwards only. It does not send the Worker's mail, which stays on
Resend. Onboarding fails with error 2008 only when *non-Cloudflare* MX records already exist on the
apex, and the apex has none.

## 3. www.quarterbackdev.com (currently 404)

Workers Custom Domains need an exact hostname match. The Worker on `quarterbackdev.com` does not receive
requests for `www.quarterbackdev.com`. Pick one of these:

- **A. Redirect www to the apex (recommended).** This keeps one canonical host, matching the new
  canonical tags. Add a proxied DNS record `A www 192.0.2.0` (or `AAAA www 100::`). This is a
  placeholder: Cloudflare intercepts the request and never connects to that address. Then add a
  Redirect Rule (template "Redirect from WWW to root"): request URL `https://www.*`, target
  `https://${1}`, status **301**, preserve query string on.
- **B. Add www as a second Worker Custom Domain.** Go to **Workers & Pages > (worker) > Settings >
  Domains & Routes > Add > Custom Domain**, then enter `www.quarterbackdev.com`. Or use wrangler
  `routes = [{ pattern = "www.quarterbackdev.com", custom_domain = true }]`. Cloudflare creates the
  DNS record and certificate, but a hostname with an existing CNAME can't be added. Both hosts then
  serve the same pages. Signups work on www already (`SIGNUP_API` lists it), and the canonical tags
  point search engines at the apex.

After either option, check that `https://www.quarterbackdev.com/` returns 301 to the apex (A) or 200
(B).

## Sources

- Resend, DMARC: https://resend.com/docs/dashboard/domains/dmarc
- Resend, Cloudflare DNS records: https://resend.com/docs/knowledge-base/cloudflare
- Resend, custom return path (default `send` subdomain): https://resend.com/docs/dashboard/domains/custom-return-path
- Cloudflare, enable Email Routing: https://developers.cloudflare.com/email-routing/get-started/enable-email-routing/
- Cloudflare, Email Service pricing (Email Routing on Workers Free and Paid, inbound unlimited): https://developers.cloudflare.com/email-service/platform/pricing/
- Cloudflare, Workers Custom Domains: https://developers.cloudflare.com/workers/configuration/routing/custom-domains/
- Cloudflare, redirect www to root: https://developers.cloudflare.com/rules/url-forwarding/examples/redirect-www-to-root/
- RFC 7489 (DMARC), identifier alignment §3.1, `adkim`/`aspf` default relaxed §6.3, external report destinations §7.1: https://www.rfc-editor.org/rfc/rfc7489
