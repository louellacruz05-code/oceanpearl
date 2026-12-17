const profileQuery = `
  SELECT first_name AS "firstName", middle_name AS "middleName", last_name AS "lastName",
    birth_date::text AS "birthDate", profile_edited_at + interval '168 hours' AS "nextEditAt",
    (profile_edited_at IS NULL OR profile_edited_at + interval '168 hours' <= clock_timestamp()) AS "canEdit"
  FROM members WHERE id = $1`;

export function registerSettings(app, { db, member, readProfile, uuid, RequestError }) {
  async function transaction(work) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  app.get('/api/settings', async (req, res) => {
    const user = await member(req);
    const { rows: [profile] } = await db.query(profileQuery, [user.id]);
    const { rows: certificates } = await db.query(`
      SELECT c.id, c.course_title, c.full_name, c.completed_at,
        last_request.status AS correction_status, last_request.requested_name
      FROM training_completions c
      LEFT JOIN LATERAL (
        SELECT status, requested_name FROM certificate_corrections
        WHERE certificate_id = c.id ORDER BY requested_at DESC, id DESC LIMIT 1
      ) last_request ON true
      WHERE c.member_id = $1 ORDER BY c.completed_at DESC, c.id`, [user.id]);
    res.json({ profile, email: user.email, signInMethod: user.via_google ? 'Google' : 'Email code', certificates });
  });

  app.post('/api/settings/profile', async (req, res) => {
    const user = await member(req);
    const { firstName, middleName, lastName, birthDate } = readProfile(req.body || {});
    const result = await transaction(async client => {
      await client.query('SELECT id FROM members WHERE id = $1 FOR UPDATE', [user.id]);
      const { rows: [profile] } = await client.query(profileQuery, [user.id]);
      if (profile.firstName === firstName && (profile.middleName || null) === middleName &&
          profile.lastName === lastName && profile.birthDate === birthDate) {
        return { changed: false, profile };
      }
      if (!profile.canEdit) return { blocked: true, profile };
      await client.query(`
        UPDATE members SET first_name = $2, middle_name = $3, last_name = $4, birth_date = $5,
          profile_edited_at = clock_timestamp() WHERE id = $1`, [user.id, firstName, middleName, lastName, birthDate]);
      const { rows: [updated] } = await client.query(profileQuery, [user.id]);
      return { changed: true, profile: updated };
    });
    if (result.blocked) {
      return res.status(429).json({
        error: 'You can save profile changes once every seven days.',
        profile: result.profile
      });
    }
    res.json(result);
  });

  app.post('/api/settings/certificates/:id/correction', async (req, res) => {
    const user = await member(req);
    const id = uuid(req.params.id);
    const submitted = req.body?.name;
    if (typeof submitted !== 'string' || submitted.length > 302 || /\p{Cc}/u.test(submitted)) {
      throw new RequestError(400, 'Enter a valid full name for the certificate.');
    }
    const name = submitted.trim().normalize('NFC').replace(/\s+/gu, ' ');
    if (!name || name.length > 302) throw new RequestError(400, 'Enter a valid full name for the certificate.');
    await transaction(async client => {
      const { rows: [certificate] } = await client.query(`
        SELECT full_name FROM training_completions WHERE id = $1 AND member_id = $2 FOR UPDATE`, [id, user.id]);
      if (!certificate) throw new RequestError(404, 'Certificate not found.');
      if (certificate.full_name.replace(/\s+/gu, ' ').trim() === name) {
        throw new RequestError(400, 'Enter a name different from the one on the certificate.');
      }
      const result = await client.query(`
        INSERT INTO certificate_corrections(certificate_id, original_name, requested_name)
        VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id`, [id, certificate.full_name, name]);
      if (!result.rowCount) throw new RequestError(409, 'This certificate already has a correction awaiting review.');
    });
    res.status(201).json({ ok: true });
  });

  app.get('/api/admin/certificate-corrections', async (req, res) => {
    await member(req, true);
    const { rows } = await db.query(`
      SELECT r.id, r.certificate_id, r.original_name, r.requested_name, r.requested_at, c.course_title, m.email
      FROM certificate_corrections r JOIN training_completions c ON c.id = r.certificate_id
      JOIN members m ON m.id = c.member_id
      WHERE r.status = 'pending' ORDER BY r.requested_at, r.id LIMIT 26`);
    res.json({ requests: rows.slice(0, 25), more: rows.length > 25 });
  });

  app.post('/api/admin/certificate-corrections/:id', async (req, res) => {
    const user = await member(req, true);
    const id = uuid(req.params.id);
    const decision = req.body?.decision;
    if (decision !== 'approved' && decision !== 'declined') {
      throw new RequestError(400, 'Choose whether to approve or decline the correction.');
    }
    await transaction(async client => {
      const certificate = await client.query(`
        SELECT c.id FROM training_completions c JOIN certificate_corrections r ON r.certificate_id = c.id
        WHERE r.id = $1 FOR UPDATE OF c`, [id]);
      if (!certificate.rowCount) throw new RequestError(404, 'Correction request not found.');
      const { rows: [request] } = await client.query(`
        UPDATE certificate_corrections SET status = $2, decided_by = $3, decided_at = clock_timestamp()
        WHERE id = $1 AND status = 'pending' RETURNING certificate_id, requested_name`, [id, decision, user.id]);
      if (!request) throw new RequestError(409, 'This correction has already been reviewed.');
      if (decision === 'approved') {
        await client.query('UPDATE training_completions SET full_name = $2 WHERE id = $1',
          [request.certificate_id, request.requested_name]);
      }
    });
    res.json({ ok: true });
  });
}
