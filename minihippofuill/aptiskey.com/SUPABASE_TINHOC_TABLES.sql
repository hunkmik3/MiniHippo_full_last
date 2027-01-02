-- ===================================================================
-- Mini Hippo Tin học — bảng riêng cho module Tin học (bộ đề theo trường, luyện thi trắc nghiệm).
-- Chạy 1 lần trước khi dùng /api/tinhoc/*. Chạy lại nhiều lần vẫn an toàn.
-- Học viên Tin học nằm trong bảng users: course = 'Tin học', learning_program = 'tinhoc',
-- band = tên trường nếu chỉ cho học 1 trường (để trống = tự chọn, đổi trường thoải mái).
-- ===================================================================

create extension if not exists pgcrypto;

create or replace function public.set_current_timestamp_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------- Bộ đề: mỗi trường 1 hoặc nhiều bộ (vd cơ bản, nâng cao) ----------
create table if not exists public.tinhoc_banks (
  id uuid primary key default gen_random_uuid(),
  school text not null,
  title text not null,
  position integer not null default 0,
  status text not null default 'draft' check (status in ('draft', 'published')),
  exam_questions integer not null default 40 check (exam_questions between 1 and 200),
  exam_minutes integer not null default 45 check (exam_minutes between 1 and 300),
  exam_chapters jsonb,                         -- null = bốc ngẫu nhiên cả bộ; {"Tên chương": số câu}
  chapters jsonb not null default '[]'::jsonb, -- số câu từng chương, tinhoc_refresh_bank() tự tính
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school, title)
);

-- ---------- Câu hỏi ----------
create table if not exists public.tinhoc_questions (
  id bigint generated always as identity primary key,
  bank_id uuid not null references public.tinhoc_banks(id) on delete cascade,
  chapter text not null default '',
  position integer not null default 0,
  kind text not null default 'choice' check (kind in ('choice', 'essay')), -- essay = hỏi đáp, chỉ có ở Học tập
  prompt text not null default '',
  image text not null default '',
  options jsonb not null default '[]'::jsonb,  -- [{"text": "...", "image": ""}]
  answers jsonb not null default '[]'::jsonb,  -- vị trí phương án đúng, tính từ 0; nhiều số = câu chọn nhiều
  explain text not null default '',
  problem text,                                -- còn lỗi cần sửa → chưa cho học viên thấy
  fingerprint text not null,                   -- chống nhập trùng câu trong 1 bộ đề
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bank_id, fingerprint)
);
create index if not exists idx_tinhoc_questions_bank on public.tinhoc_questions(bank_id, position, id);

-- ---------- Lượt thi ----------
-- paper: [[id câu, thứ tự phương án, đáp án đúng, đã chọn], ...] vd [812, "2013", "1", "1"].
-- Các vị trí đều tính theo phương án gốc; giữ cả đáp án lúc thi để xem lại luôn khớp điểm.
create table if not exists public.tinhoc_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  bank_id uuid not null references public.tinhoc_banks(id) on delete cascade,
  paper jsonb not null,
  total integer not null,
  correct integer not null default 0,
  score numeric(4,2) not null default 0,       -- thang 10
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  submitted_at timestamptz,
  duration_seconds integer,
  is_overtime boolean not null default false   -- nộp quá giờ: vẫn lưu, không tính xếp hạng
);
create index if not exists idx_tinhoc_attempts_user on public.tinhoc_attempts(user_id, bank_id, started_at);
create index if not exists idx_tinhoc_attempts_bank on public.tinhoc_attempts(bank_id, submitted_at) where submitted_at is not null;

-- ---------- Bốc đề ngẫu nhiên ngay trong database (khỏi tải cả nghìn câu ra ngoài) ----------
create or replace function public.tinhoc_draw(p_bank uuid)
returns setof public.tinhoc_questions
language sql volatile
set search_path = public
as $$
  with bank as (select * from tinhoc_banks where id = p_bank),
  ready as (
    select q.id, q.chapter, row_number() over (partition by q.chapter order by random()) as turn
    from tinhoc_questions q
    where q.bank_id = p_bank and q.kind = 'choice' and q.problem is null
  ),
  picked as (
    select r.id from ready r, bank b
    where b.exam_chapters is null or r.turn <= coalesce((b.exam_chapters ->> r.chapter)::int, 0)
    order by random()
    limit (select exam_questions from bank)
  )
  select q.* from tinhoc_questions q join picked using (id) order by random();
$$;

-- ---------- Bảng xếp hạng: lượt cao điểm nhất của mỗi người, bằng điểm thì ai làm nhanh hơn đứng trên ----------
create or replace function public.tinhoc_ranking(p_bank uuid, p_since timestamptz default null, p_limit integer default 50, p_user uuid default null)
returns table (
  place bigint, people bigint, user_id uuid, full_name text, account_code text, attempts bigint,
  score numeric, correct integer, total integer, duration_seconds integer, submitted_at timestamptz
)
language sql stable
set search_path = public
as $$
  with done as (
    select a.*, count(*) over (partition by a.user_id) as attempts,
      row_number() over (partition by a.user_id order by a.score desc, a.duration_seconds, a.submitted_at) as best
    from tinhoc_attempts a
    where a.bank_id = p_bank and a.submitted_at is not null and not a.is_overtime
      and (p_since is null or a.submitted_at >= p_since)
  ),
  ranked as (
    select row_number() over (order by d.score desc, d.duration_seconds, d.submitted_at) as place, count(*) over () as people,
      u.id as user_id, u.full_name::text, u.account_code::text, d.attempts, d.score, d.correct, d.total, d.duration_seconds, d.submitted_at
    from done d join users u on u.id = d.user_id
    where d.best = 1 and coalesce(u.role, '') <> 'admin'
  )
  select * from ranked r where r.place <= p_limit or r.user_id = p_user order by r.place;
$$;

-- ---------- Đếm lại số câu từng chương ----------
create or replace function public.tinhoc_refresh_bank(p_bank uuid)
returns jsonb
language sql volatile
set search_path = public
as $$
  update tinhoc_banks set chapters = coalesce((
    select jsonb_agg(jsonb_build_object('title', c.chapter, 'choice', c.choice, 'essay', c.essay, 'problem', c.problem) order by c.first)
    from (
      select chapter, min(position) as first,
        count(*) filter (where kind = 'choice' and problem is null) as choice,
        count(*) filter (where kind = 'essay' and problem is null) as essay,
        count(*) filter (where problem is not null) as problem
      from tinhoc_questions where bank_id = p_bank group by chapter
    ) c
  ), '[]'::jsonb)
  where id = p_bank
  returning chapters;
$$;

-- ---------- Tự cập nhật updated_at + khoá truy cập trực tiếp (chỉ API máy chủ đọc/ghi) ----------
do $$
declare t text;
begin
  foreach t in array array['tinhoc_banks', 'tinhoc_questions'] loop
    execute format('drop trigger if exists trg_%s_updated_at on public.%I', t, t);
    execute format('create trigger trg_%s_updated_at before update on public.%I
      for each row execute function public.set_current_timestamp_updated_at()', t, t);
  end loop;
  foreach t in array array['tinhoc_banks', 'tinhoc_questions', 'tinhoc_attempts'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Hàm trong schema public mặc định ai cũng gọi được qua API của Supabase → chỉ để máy chủ gọi.
revoke execute on function public.tinhoc_draw(uuid) from public, anon, authenticated;
revoke execute on function public.tinhoc_ranking(uuid, timestamptz, integer, uuid) from public, anon, authenticated;
revoke execute on function public.tinhoc_refresh_bank(uuid) from public, anon, authenticated;
grant execute on function public.tinhoc_draw(uuid) to service_role;
grant execute on function public.tinhoc_ranking(uuid, timestamptz, integer, uuid) to service_role;
grant execute on function public.tinhoc_refresh_bank(uuid) to service_role;

-- Báo PostgREST đọc lại cấu trúc bảng (dùng được ngay).
notify pgrst, 'reload schema';
