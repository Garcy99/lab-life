-- Run once when introducing the Madrid FabLab and Fashion Lab targets.
-- Existing lab IDs, screen IDs, token hashes and all scheduled work are kept.
-- Weekly hours are copied by value; subsequent edits are independent.
update public.ll_boards
set content = content || jsonb_build_object(
 'hours',(content->'hours') || jsonb_build_object(
   'MADRID FAB LAB',content->'hours'->'FAB LAB',
   'MADRID FASHION LAB',content->'hours'->'FASHION LAB'),
 'submissions',coalesce((select jsonb_agg(case when coalesce(jsonb_array_length(e->'labs'),0)=0 then e || jsonb_build_object('labs',jsonb_build_array('FAB LAB','FASHION LAB','BUILDING TECH LAB')) else e end) from jsonb_array_elements(content->'submissions') e),'[]'::jsonb),
 'posters',coalesce((select jsonb_agg(case when coalesce(jsonb_array_length(e->'labs'),0)=0 then e || jsonb_build_object('labs',jsonb_build_array('FAB LAB','FASHION LAB','BUILDING TECH LAB')) else e end) from jsonb_array_elements(content->'posters') e),'[]'::jsonb),
 'appearance',coalesce(content->'appearance','{}'::jsonb) || '{"font":"montserrat"}'::jsonb
),revision=revision+1,updated_at=now()
where not (content->'hours' ? 'MADRID FAB LAB');
