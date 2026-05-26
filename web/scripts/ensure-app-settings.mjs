import Database from "better-sqlite3";

const db = new Database(".data/app.db");
db.exec(`
  create table if not exists app_settings (
    key text primary key,
    value text not null,
    updated_at integer not null
  )
`);
console.log("app_settings ready");
