const n=(tag,text,cls)=>{const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e;};
const action=(text,fn,cls='button')=>{const b=n('button',text,cls);b.type='button';b.addEventListener('click',fn);return b;};
const url=(text,href)=>{const a=n('a',text,'button secondary');a.href=href;return a;};
const note=t=>n('p',t,'sub');
const date=t=>new Date(t).toLocaleDateString(undefined,{timeZone:'Asia/Manila',year:'numeric',month:'short',day:'numeric'});
const cert=id=>url('Download PDF certificate','/api/certificates/'+id);
const error=(root,e)=>{const old=root.querySelector('.training-error');old?.remove();const el=n('p',e.message,'error training-error');el.role='alert';root.append(el);};
async function busy(b,fn,root){b.disabled=true;try{await fn();}catch(e){error(root,e);}finally{b.disabled=false;}}
export async function mountTraining(root,user,api,logout){
  const header=n('div',null,'admin-head');const intro=n('div');intro.append(n('p','OCEANPEARL LEARNING','eyebrow'),n('h1','Welcome, '+user.firstName),note('Choose a course, complete its lessons and earn your certificate.'));
  const controls=n('div',null,'learning-controls');if(user.admin)controls.append(url('Admin dashboard','/admin'));controls.append(url('Settings','/settings'),logout());header.append(intro,controls);
  const content=n('div',null,'learning-content');root.append(header,content);
  async function catalogue(){
    content.replaceChildren(note('Loading your courses…'));
    try {
      const {courses}=await api('/courses');content.replaceChildren();
      if(!courses.length){content.append(note('No courses are available yet. Please check back soon.'));return;}
      const grid=n('div',null,'course-grid');
      for(const c of courses){
        const card=n('article',null,'course-card');card.append(n('span',c.sample?'SAMPLE COURSE':'TRAINING COURSE','course-tag'),n('h2',c.title),note(c.description));
        const count=Number(c.completed_lessons),total=Number(c.lesson_count);
        const p=n('progress');p.max=total;p.value=count;p.setAttribute('aria-label',c.title+' progress');
        card.append(p,n('p',count+' of '+total+' lessons complete','course-meta'));
        if(c.certificate_id){card.append(n('p','Completed '+date(c.completed_at),'success-note'),cert(c.certificate_id));}
        if(c.published)card.append(action(c.certificate_id?'Review course':c.started_at?'Continue course':'View course',()=>reader(c.id),c.certificate_id?'button secondary':'button'));
        grid.append(card);
      }
      content.append(n('h2','Your courses'),grid);
    }catch(e){content.replaceChildren();error(content,e);}
  }
  async function reader(id,selected=0){
    try {
      const data=await api('/courses/'+id);const c=data.course;const completed=new Set(data.progress);
      content.replaceChildren(action('← All courses',catalogue,'text-button'));
      const head=n('div',null,'course-intro');head.append(n('span',c.sample?'SAMPLE COURSE':'TRAINING COURSE','course-tag'),n('h2',c.title),note(c.description));content.append(head);
      if(c.sample)content.append(n('p','Demonstration content only. The sample certificate is not a driving licence or qualification.','notice'));
      if(!data.enrolled){
        const b=action('Start course',()=>busy(b,async()=>{await api('/courses/'+id+'/enroll',{});await reader(id);},content));content.append(b);return;
      }
      const layout=n('div',null,'lesson-layout'),nav=n('nav',null,'lesson-nav'),body=n('article',null,'lesson-body');nav.setAttribute('aria-label','Course lessons');
      c.lessons.forEach((l,i)=>{const b=action((completed.has(i)?'✓ ':'')+(i+1)+'. '+l.title,()=>reader(id,i),'lesson-tab');b.setAttribute('aria-current',i===selected?'step':'false');nav.append(b);});
      const lesson=c.lessons[selected];body.append(n('p','LESSON '+(selected+1)+' OF '+c.lessons.length,'eyebrow'),n('h3',lesson.title),n('div',lesson.content,'lesson-text'));
      if(!completed.has(selected)){
        const b=action('Mark lesson complete',()=>busy(b,async()=>{await api('/courses/'+id+'/lessons/'+selected,{});await reader(id,Math.min(selected+1,c.lessons.length-1));},body));body.append(b);
      }else{body.append(n('p','✓ Lesson completed','success-note'));if(selected<c.lessons.length-1)body.append(action('Next lesson →',()=>reader(id,selected+1)));}
      layout.append(nav,body);content.append(layout);
      const end=n('div',null,'completion-area');
      if(data.certificate){end.append(n('h3','Course completed'),note('Completed '+date(data.certificate.completed_at)+'. Your personalized certificate is ready.'),cert(data.certificate.id));}
      else {
        end.append(note(completed.size+' of '+c.lessons.length+' lessons complete. Read and mark every lesson complete to receive your certificate.'));
        const b=action('Finish course & get certificate',()=>busy(b,async()=>{await api('/courses/'+id+'/complete',{});await reader(id,selected);},end));b.disabled=completed.size!==c.lessons.length;end.append(b);
      }
      content.append(end);
    }catch(e){error(content,e);}
  }
  await catalogue();
}
export function mountAdminTraining(root,api){
  const section=n('section',null,'training-admin');section.append(n('p','OCEANPEARL LEARNING','eyebrow'),n('h2','Training dashboard'),note('Manage courses and see learner progress and completed certificates.'));
  const tabs=n('div',null,'learning-controls'),content=n('div');
  function open(render) {
    const view = n('div');
    content.replaceChildren(view);
    render(view);
  }
  const sections = [['Learner progress', report], ['Courses', courses], ['Publish a course', editor], ['Certificate corrections', corrections]];
  tabs.append(...sections.map(([label, render]) => action(label, () => open(render), 'button secondary')));
  section.append(tabs,content);root.prepend(section);
  async function report(content){
    content.replaceChildren();
    const form=n('form',null,'training-search'),q=n('input');q.type='search';q.placeholder='Search learner, email or course';q.maxLength=100;q.setAttribute('aria-label','Search training records');
    const label=n('label',null,'check'),filter=n('input');filter.type='checkbox';label.append(filter,' Completed only');
    const search=n('button','Search','button');search.type='submit';form.append(q,label,search);const out=n('div');content.append(form,out);
    async function load(page=1){
      out.replaceChildren(note('Loading training records…'));
      try{
        const r=await api('/admin/training?'+new URLSearchParams({q:q.value,page,completed:filter.checked}));out.replaceChildren();
        if(!r.records.length){out.append(note('No matching training records yet. Records appear when learners start a course.'));return;}
        const wrap=n('div',null,'table-wrap'),table=n('table'),head=table.createTHead().insertRow();
        for(const text of ['Learner','Email','Course','Progress','Completed','Certificate'])head.append(n('th',text));
        const rows=table.createTBody();for(const r of r.records){const row=rows.insertRow();[r.certificate_name||r.full_name,r.email,r.title,r.completed_lessons+'/'+r.lesson_count,r.completed_at?date(r.completed_at):'In progress'].forEach(v=>row.insertCell().textContent=v);const cell=row.insertCell();if(r.certificate_id)cell.append(cert(r.certificate_id));else cell.textContent='—';}
        wrap.append(table);out.append(wrap);const paging=n('div',null,'paging');const prev=action('Previous',()=>load(page-1),'text-button');prev.disabled=page===1;const next=action('Next',()=>load(page+1),'text-button');next.disabled=!r.next;paging.append(prev,n('span','Page '+page),next);out.append(paging);
      }catch(e){out.replaceChildren();error(out,e);}
    }
    form.addEventListener('submit',e=>{e.preventDefault();load();});filter.addEventListener('change',()=>load());await load();
  }
  async function courses(content){
    content.replaceChildren(note('Loading courses…'));
    try{const r=await api('/admin/courses');content.replaceChildren();const grid=n('div',null,'course-grid');for(const c of r.courses){const card=n('article',null,'course-card');card.append(n('span',c.sample?'SAMPLE COURSE':'TRAINING COURSE','course-tag'),n('h3',c.title),note(c.description),note(c.lessons.length+' lessons · '+c.enrolled+' learners · '+c.completed+' completions'),n('p',c.published?'Published':'Archived','course-meta'));
      const b=action(c.published?'Archive course':'Republish course',()=>busy(b,async()=>{await api('/admin/courses/'+c.id+'/visibility',{published:!c.published});await courses(content);},card),'button secondary');card.append(b);grid.append(card);}content.append(note('Archive samples when your real training is ready. Existing certificates remain available. Publish a new course to replace its content.'),grid);}catch(e){content.replaceChildren();error(content,e);}
  }
  function editor(content){
    content.replaceChildren(n('h3','Publish a course'),note('Add lesson text, then publish. Learners complete every lesson to receive a certificate. Published content is kept with its course records.'));
    const form=n('form',null,'course-editor');
    function field(label,max,area=false){const w=n('label',label,'field'),i=n(area?'textarea':'input');i.required=true;i.maxLength=max;w.append(i);form.append(w);return i;}
    const title=field('Course title (up to 200 characters)',200),description=field('Description (up to 1,000 characters)',1000,true);
    const sample=n('input');sample.type='checkbox';sample.checked=true;const check=n('label',null,'check');check.append(sample,' This is a sample course. Label its certificates as demonstrations.');form.append(check);
    const lessons=n('div',null,'editor-lessons');form.append(lessons);const fields=[];
    function add(){if(fields.length===30)return;const box=n('fieldset');box.append(n('legend','Lesson '+(fields.length+1)));const a=n('input'),b=n('textarea');a.placeholder='Lesson title';a.maxLength=200;a.required=true;a.setAttribute('aria-label','Lesson '+(fields.length+1)+' title');b.placeholder='Lesson content (up to 8,000 characters)';b.maxLength=8000;b.required=true;b.setAttribute('aria-label','Lesson '+(fields.length+1)+' content');box.append(a,b);lessons.append(box);fields.push({title:a,content:b});}
    add();const addButton=action('+ Add lesson',add,'button secondary'),publish=n('button','Publish course','button');publish.type='submit';form.append(addButton,publish);content.append(form);
    form.addEventListener('submit',e=>{e.preventDefault();busy(publish,async()=>{await api('/admin/courses',{title:title.value,description:description.value,sample:sample.checked,lessons:fields.map(f=>({title:f.title.value,content:f.content.value}))});await courses(content);},content);});
  }
  async function corrections(target, message = '') {
    target.replaceChildren(n('p', 'Loading certificate corrections…', 'sub'));
    try {
      const { requests, more } = await api('/admin/certificate-corrections');
      if (!target.isConnected) return;
      target.replaceChildren(n('h3', 'Certificate corrections'));
      if (message) {
        const status = n('p', message, 'success-note');
        status.role = 'status';
        status.tabIndex = -1;
        target.append(status);
        status.focus();
      }
      if (!requests.length) {
        target.append(note('No certificate corrections are awaiting review.'));
        return;
      }
      if (more) target.append(note('Showing the oldest 25 pending requests. More requests appear as you review these.'));
      const grid = n('div', null, 'course-grid');
      target.append(grid);
      for (const request of requests) {
        const card = n('article', null, 'course-card');
        const fields = n('dl', null, 'settings-details');
        for (const [label, value] of [
          ['Learner email', request.email], ['Name on certificate', request.original_name],
          ['Requested name', request.requested_name], ['Requested', date(request.requested_at)]
        ]) fields.append(n('dt', label), n('dd', value));
        const actions = n('div', null, 'learning-controls');
        const approve = action('Approve and reissue', () => decide('approved'));
        const decline = action('Decline', () => decide('declined'), 'button secondary');
        actions.append(approve, decline);
        card.append(n('h3', request.course_title), fields, actions);
        grid.append(card);
        async function decide(decision) {
          approve.disabled = decline.disabled = true;
          try {
            await api('/admin/certificate-corrections/' + request.id, { decision });
            if (target.isConnected) await corrections(target, decision === 'approved'
              ? 'Correction approved. The updated PDF is ready for the learner.' : 'Correction declined.');
          } catch (e) {
            error(card, e);
            approve.disabled = decline.disabled = false;
          }
        }
      }
    } catch (e) {
      target.replaceChildren();
      error(target, e);
    }
  }
  open(report);
}
