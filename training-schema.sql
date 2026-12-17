CREATE TABLE IF NOT EXISTS training_courses (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL, description text NOT NULL,
 lessons jsonb NOT NULL, sample boolean NOT NULL DEFAULT false, published boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(), CHECK (jsonb_array_length(lessons) BETWEEN 1 AND 30)
);
CREATE TABLE IF NOT EXISTS training_enrollments (
 member_id uuid NOT NULL REFERENCES members(id), course_id uuid NOT NULL REFERENCES training_courses(id),
 started_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(member_id,course_id)
);
CREATE TABLE IF NOT EXISTS training_progress (
 member_id uuid NOT NULL, course_id uuid NOT NULL, lesson_index integer NOT NULL CHECK(lesson_index>=0),
 completed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(member_id,course_id,lesson_index),
 FOREIGN KEY(member_id,course_id) REFERENCES training_enrollments(member_id,course_id)
);
CREATE TABLE IF NOT EXISTS training_completions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), member_id uuid NOT NULL, course_id uuid NOT NULL,
 full_name text NOT NULL, course_title text NOT NULL, sample boolean NOT NULL,
 completed_at timestamptz NOT NULL DEFAULT now(), UNIQUE(member_id,course_id),
 FOREIGN KEY(member_id,course_id) REFERENCES training_enrollments(member_id,course_id)
);
CREATE INDEX IF NOT EXISTS training_completions_date ON training_completions(completed_at DESC,id);
ALTER TABLE members ADD COLUMN IF NOT EXISTS profile_edited_at timestamptz;
CREATE TABLE IF NOT EXISTS certificate_corrections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 certificate_id uuid NOT NULL REFERENCES training_completions(id),
 original_name text NOT NULL,
 requested_name text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
 requested_at timestamptz NOT NULL DEFAULT now(),
 decided_at timestamptz,
 decided_by uuid REFERENCES members(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS certificate_corrections_one_pending
 ON certificate_corrections(certificate_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS certificate_corrections_by_certificate
 ON certificate_corrections(certificate_id, requested_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS certificate_corrections_pending_order
 ON certificate_corrections(requested_at, id) WHERE status = 'pending';
INSERT INTO training_courses(id,title,description,sample,lessons) VALUES
 ('4e793d94-f309-4df9-8ba6-6f8ac7db0001','Driving Fundamentals — Sample','Try the OceanPearl learning experience with three demonstration lessons. This is sample content for testing the course and certificate system.',true,
 '[{"title":"Vehicle familiarization","content":"Welcome to the Driving Fundamentals sample course.\n\nThis demonstration represents a vehicle familiarization lesson. Your final course can include instructor-approved material about vehicle controls, preparation and supervised practice.\n\nFor this sample, read the lesson and select Mark lesson complete. Your progress is saved to your OceanPearl account. This lesson provides no practical driving instruction or driving qualification."},{"title":"Road signs and awareness","content":"This sample represents a road signs and awareness lesson.\n\nWhen you replace this content, add the applicable local traffic rules, approved training material and illustrations here. This demonstration intentionally contains no jurisdiction-specific driving rules.\n\nMark this lesson complete to continue testing the learning workflow."},{"title":"Course review","content":"You have reached the final demonstration lesson.\n\nIn your final course, this section can summarize the training and the next steps agreed by your instructors.\n\nAfter marking all three lessons complete, choose Finish course to record completion and download a sample PDF certificate with your registered full name. The certificate is a demonstration and does not authorize driving."}]'::jsonb),
 ('4e793d94-f309-4df9-8ba6-6f8ac7db0002','Driving Readiness — Sample','A second demonstration course for trying enrollment, progress tracking and personalized certificates.',true,
 '[{"title":"Course orientation","content":"Welcome to the Driving Readiness demonstration.\n\nThis placeholder shows how learners start a separate course and keep its progress independently. Replace this text with approved course objectives and instructor information before offering real training.\n\nRead this sample and mark the lesson complete."},{"title":"Practice plan","content":"This demonstration represents a lesson about planning supervised practice.\n\nYour final lesson can contain instructor-provided material and relevant resources. There are no practical driving instructions in this sample.\n\nMark this lesson complete to test progress tracking."},{"title":"Completion and certificate","content":"This is the final sample lesson.\n\nMark every lesson complete and then select Finish course. OceanPearl will save the completion date and generate your sample certificate. You can return to download it again.\n\nAdmins can see the course, learner, progress and completion in the dashboard. This demonstration certificate is not a driving licence or professional qualification."}]'::jsonb)
ON CONFLICT(id) DO NOTHING;
