CREATE TABLE steps (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  journey_id integer NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  photo_path text,
  position integer NOT NULL CHECK (position > 0),
  happened_on date NOT NULL,
  CONSTRAINT steps_position_uq UNIQUE (journey_id, position) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE comments (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  journey_id integer NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
  author_id integer NOT NULL REFERENCES users(id),
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX comments_author_idx ON comments (author_id);
CREATE INDEX comments_journey_idx ON comments (journey_id, created_at) WHERE deleted_at IS NULL;
