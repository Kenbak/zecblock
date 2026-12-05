#!/bin/bash
# Usage: apply.sh <database>. Creates/updates zecblock_api; never prints the password.
set -euo pipefail
db="$1"
f=/etc/zecblock/api-db.env
install -d -m 0700 -o root -g root /etc/zecblock
if [ ! -f "$f" ]; then
  ( umask 077; printf 'DB_USER=zecblock_api\nDB_PASSWORD=%s\n' "$(openssl rand -hex 32)" > "$f" )
fi
chmod 0600 "$f"
pwfile=/run/zecblock-api-pw.psql
trap 'shred -u "$pwfile" 2>/dev/null || true' EXIT
( umask 077; printf "\\\\set pw '%s'\n" "$(sed -n 's/^DB_PASSWORD=//p' "$f")" > "$pwfile" )
chown postgres "$pwfile"
sudo -u postgres psql -X -q -v db="$db" -d "$db" < "$(dirname "$0")/role.sql"
q() { sudo -u postgres psql -X -At -d "$db" -c "$1"; }
echo "role:     $(q "select rolname||' super='||rolsuper||' login='||rolcanlogin||' connlimit='||rolconnlimit from pg_roles where rolname='zecblock_api'")"
echo "grants:   $(q "select string_agg(privilege_type||'='||n, ' ') from (select privilege_type, count(*) n from information_schema.role_table_grants where grantee='zecblock_api' group by 1 order by 1) s")"
echo "writes:   $(q "select string_agg(table_name||'('||p||')', ' ') from (select table_name, string_agg(privilege_type, ',' order by privilege_type) p from information_schema.role_table_grants where grantee='zecblock_api' and privilege_type<>'SELECT' group by 1) s")"
echo "unreadable relations: $(q "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','v','m','p','f') and not has_table_privilege('zecblock_api', c.oid, 'SELECT')")"
