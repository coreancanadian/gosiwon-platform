-- How many identical rooms a room type stands for. A gosiwon often has a
-- dozen rooms at the same price; hosts list "ROOM A × 6" rather than six rows.
alter table public.rooms
  add column if not exists room_count int not null default 1
    check (room_count between 1 and 500);
