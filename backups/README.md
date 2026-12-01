# Backups

`dartsapp-backup.json.gpg` is an AES-256 encrypted copy of the whole database, refreshed twice a week by the *Keep Supabase awake + backup* workflow. Only someone with the `BACKUP_PASSPHRASE` can open it. Earlier versions are in this folder's git history.

To restore, see `scripts/restore.mjs`.
