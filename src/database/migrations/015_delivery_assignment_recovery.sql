-- H4: distinguish an audited administrative recovery from rider rejection.
ALTER TABLE delivery_assignment_history
  DROP CONSTRAINT delivery_assignment_history_action_check;
ALTER TABLE delivery_assignment_history
  ADD CONSTRAINT delivery_assignment_history_action_check
  CHECK (action IN ('assigned', 'reassigned', 'accepted', 'rejected', 'recovered'));

-- Supports the admin's aged, unaccepted-assignment queue.
CREATE INDEX delivery_tasks_stale_assignment_idx
  ON delivery_tasks (assigned_at, id)
  WHERE status = 'assigned' AND accepted_at IS NULL;
