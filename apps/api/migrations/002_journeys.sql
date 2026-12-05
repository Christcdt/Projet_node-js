CREATE TABLE journeys (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  author_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  summary text NOT NULL DEFAULT '',
  cover_path text,
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('public', 'private')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  search tsvector GENERATED ALWAYS AS (to_tsvector('french', title || ' ' || summary)) STORED
);

CREATE INDEX journeys_author_idx ON journeys (author_id);
CREATE INDEX journeys_search_idx ON journeys USING gin (search);

CREATE TABLE journey_tags (
  journey_id integer NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
  tag text NOT NULL,
  PRIMARY KEY (journey_id, tag)
);

CREATE INDEX journey_tags_tag_idx ON journey_tags (tag);
