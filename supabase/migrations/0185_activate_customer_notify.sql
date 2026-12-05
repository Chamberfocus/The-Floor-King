-- Activate customer-facing emails and texts (staff stays on).
-- Idempotent. Do NOT set posting_enabled. Does not change money tables.
-- Messages still need Resend (email) and Telnyx or Twilio (text) env keys.

update public.business_settings
set notify_customers = true,
    notify_staff = true
where id = 'default';
