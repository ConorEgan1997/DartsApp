-- Lets the backup (GitHub, using your secret key) read every table, and a restore write them back.
-- Newer Supabase projects don't grant this to the secret key's role automatically.
-- Only the secret key gets this (never the app); keep that key in GitHub secrets only.
-- Run after 009. Safe to run more than once.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
