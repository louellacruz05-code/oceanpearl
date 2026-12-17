import { readFile } from 'node:fs/promises';
import { certificatePdf } from './certificate.js';
export function registerTraining(app, {db,session,isAdmin,RequestError}) {
  let ready;
  async function schema() {
    return ready ??= (async()=>{
      const c=await db.connect();
      try { await c.query('BEGIN'); await c.query('SELECT pg_advisory_xact_lock(808232001)'); await c.query(await readFile(new URL('./training-schema.sql',import.meta.url),'utf8')); await c.query('COMMIT'); }
      catch(e){await c.query('ROLLBACK');throw e;} finally{c.release();}
    })().catch(e=>{ready=undefined;throw e;});
  }
  async function member(req,admin=false) {
    const u=await session(req);
    if(!u)throw new RequestError(401,'Sign in to continue.');
    if(!u.birth_date)throw new RequestError(403,'Complete your profile first.');
    if(admin&&!isAdmin(u))throw new RequestError(403,'This account does not have admin access.');
    await schema();return u;
  }
  function uuid(s){if(typeof s!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s))throw new RequestError(400,'Invalid record.');return s;}
  async function course(id,client=db){const {rows:[c]}=await client.query('SELECT * FROM training_courses WHERE id=$1 AND published=true',[uuid(id)]);if(!c)throw new RequestError(404,'This course is not available.');return c;}
  app.get('/api/courses',async(req,res)=>{
    const u=await member(req);
    const {rows}=await db.query(`SELECT c.id,c.title,c.description,c.sample,c.published,jsonb_array_length(c.lessons) AS lesson_count,
      e.started_at, (SELECT count(*)::int FROM training_progress p WHERE p.member_id=$1 AND p.course_id=c.id) AS completed_lessons,
      x.id AS certificate_id,x.completed_at FROM training_courses c
      LEFT JOIN training_enrollments e ON e.course_id=c.id AND e.member_id=$1
      LEFT JOIN training_completions x ON x.course_id=c.id AND x.member_id=$1
      WHERE c.published OR x.id IS NOT NULL ORDER BY c.created_at,c.id`,[u.id]);res.json({courses:rows});
  });
  app.get('/api/courses/:id',async(req,res)=>{
    const u=await member(req);const c=await course(req.params.id);
    const {rows:progress}=await db.query('SELECT lesson_index FROM training_progress WHERE member_id=$1 AND course_id=$2',[u.id,c.id]);
    const {rows:[e]}=await db.query('SELECT started_at FROM training_enrollments WHERE member_id=$1 AND course_id=$2',[u.id,c.id]);
    const {rows:[x]}=await db.query('SELECT id,completed_at FROM training_completions WHERE member_id=$1 AND course_id=$2',[u.id,c.id]);
    res.json({course:c,progress:progress.map(p=>p.lesson_index),enrolled:Boolean(e),certificate:x||null});
  });
  app.post('/api/courses/:id/enroll',async(req,res)=>{
    const u=await member(req);const c=await course(req.params.id);
    await db.query('INSERT INTO training_enrollments(member_id,course_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[u.id,c.id]);res.json({ok:true});
  });
  app.post('/api/courses/:id/lessons/:index',async(req,res)=>{
    const u=await member(req);const c=await course(req.params.id);const i=Number(req.params.index);
    if(!Number.isInteger(i)||i<0||i>=c.lessons.length)throw new RequestError(400,'Invalid lesson.');
    const r=await db.query(`INSERT INTO training_progress(member_id,course_id,lesson_index)
      SELECT member_id,course_id,$3 FROM training_enrollments WHERE member_id=$1 AND course_id=$2
      ON CONFLICT DO NOTHING RETURNING lesson_index`,[u.id,c.id,i]);
    if(!r.rows.length){const e=await db.query('SELECT 1 FROM training_enrollments WHERE member_id=$1 AND course_id=$2',[u.id,c.id]);if(!e.rows.length)throw new RequestError(400,'Start this course first.');}
    res.json({ok:true});
  });
  app.post('/api/courses/:id/complete',async(req,res)=>{
    const u=await member(req);const cl=await db.connect();
    try {
      await cl.query('BEGIN');
      const {rows:[c]}=await cl.query('SELECT * FROM training_courses WHERE id=$1 AND published=true FOR SHARE',[uuid(req.params.id)]);
      if(!c)throw new RequestError(404,'This course is not available.');
      const {rows:[p]}=await cl.query('SELECT count(*)::int AS n FROM training_progress WHERE member_id=$1 AND course_id=$2 AND lesson_index>=0 AND lesson_index<$3',[u.id,c.id,c.lessons.length]);
      if(p.n!==c.lessons.length)throw new RequestError(400,'Complete every lesson before finishing the course.');
      await cl.query(`INSERT INTO training_completions(member_id,course_id,full_name,course_title,sample)
        SELECT id, $2, concat_ws(' ', first_name, middle_name, last_name), $3, $4 FROM members WHERE id=$1
        ON CONFLICT(member_id,course_id) DO NOTHING`,[u.id,c.id,c.title,c.sample]);
      const {rows:[x]}=await cl.query('SELECT id,completed_at FROM training_completions WHERE member_id=$1 AND course_id=$2',[u.id,c.id]);
      await cl.query('COMMIT');res.json({certificate:x});
    } catch(e){await cl.query('ROLLBACK');throw e;}finally{cl.release();}
  });
  app.get('/api/certificates/:id',async(req,res)=>{
    const u=await member(req);
    const {rows:[x]}=await db.query('SELECT * FROM training_completions WHERE id=$1',[uuid(req.params.id)]);
    if(!x||x.member_id!==u.id&&!isAdmin(u))throw new RequestError(404,'Certificate not found.');
    const pdf=await certificatePdf(x);
    res.set({'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="OceanPearl-Certificate-'+x.id+'.pdf"','Cache-Control':'private, no-store'}).send(pdf);
  });
  app.get('/api/admin/courses',async(req,res)=>{
    await member(req,true);
    const {rows}=await db.query(`SELECT c.*, (SELECT count(*)::int FROM training_enrollments e WHERE e.course_id=c.id) AS enrolled,
      (SELECT count(*)::int FROM training_completions x WHERE x.course_id=c.id) AS completed FROM training_courses c ORDER BY c.created_at DESC`);res.json({courses:rows});
  });
  app.post('/api/admin/courses',async(req,res)=>{
    await member(req,true);const b=req.body||{};
    function text(v,max){if(typeof v!=='string'||!v.trim()||v.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v))throw new RequestError(400,'Enter valid course and lesson text within the displayed limits.');return v.trim();}
    const title=text(b.title,200),description=text(b.description,1000);
    if(!Array.isArray(b.lessons)||!b.lessons.length||b.lessons.length>30)throw new RequestError(400,'Add 1 to 30 lessons.');
    const lessons=b.lessons.map(l=>({title:text(l.title,200),content:text(l.content,8000)}));
    const {rows:[c]}=await db.query('INSERT INTO training_courses(title,description,lessons,sample) VALUES($1,$2,$3,$4) RETURNING id',[title,description,JSON.stringify(lessons),b.sample===true]);res.status(201).json({id:c.id});
  });
  app.post('/api/admin/courses/:id/visibility',async(req,res)=>{
    await member(req,true);if(typeof req.body?.published!=='boolean')throw new RequestError(400,'Choose a visibility.');
    const r=await db.query('UPDATE training_courses SET published=$1 WHERE id=$2 RETURNING id',[req.body.published,uuid(req.params.id)]);
    if(!r.rows.length)throw new RequestError(404,'Course not found.');res.json({ok:true});
  });
  app.get('/api/admin/training',async(req,res)=>{
    await member(req,true);
    const page=Number(req.query.page||1),q=typeof req.query.q==='string'?req.query.q.trim().slice(0,100):'';
    if(!Number.isInteger(page)||page<1||page>100000)throw new RequestError(400,'Invalid page.');
    const completed=req.query.completed==='true';
    const {rows}=await db.query(`SELECT m.email,concat_ws(' ',m.first_name,m.middle_name,m.last_name) AS full_name,c.title,c.sample,
      e.started_at,jsonb_array_length(c.lessons) AS lesson_count,
      (SELECT count(*)::int FROM training_progress p WHERE p.member_id=e.member_id AND p.course_id=e.course_id) AS completed_lessons,
      x.id AS certificate_id,x.completed_at,x.full_name AS certificate_name
      FROM training_enrollments e JOIN members m ON m.id=e.member_id JOIN training_courses c ON c.id=e.course_id
      LEFT JOIN training_completions x ON x.member_id=e.member_id AND x.course_id=e.course_id
      WHERE ($2=false OR x.id IS NOT NULL) AND strpos(lower(concat_ws(' ',m.first_name,m.middle_name,m.last_name,m.email,c.title)),lower($1))>0
      ORDER BY e.started_at DESC,e.member_id,e.course_id LIMIT 26 OFFSET $3`,[q,completed,(page-1)*25]);
    res.json({records:rows.slice(0,25),next:rows.length>25});
  });
  app.get('/api/training/ready', async (req,res)=>{
    if(!db)throw new RequestError(503,'Training is being configured.');
    await schema();res.json({ready:true});
  });
  return {member,uuid};
}
