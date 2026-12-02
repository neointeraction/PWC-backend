-- Data-only migration (no schema change): PWC merged two pairs of career clusters.
--   "Arts, Design & Creative" + "Media & Entertainment" -> "Creative Arts, Design & Media"
--   "Logistics & Maritime"    + "Aviation"              -> "Mobility, Transportation & Logistics"
--
-- Industries, domains and job roles are untouched: the first cluster of each pair is renamed
-- in place (keeps its id), the second cluster's industries are moved under it, and the
-- emptied cluster is soft-deleted. Career Fit scoring keys on (industry, domain), so scores
-- don't change.
--
-- Cluster *names* are also copied as plain text in a few places that are matched by value,
-- so those are rewritten too:
--   - ug_courses."careerCluster"  (career-library detail "related UG courses" lookup)
--   - domain_weights.cluster      (label only)
--   - assessment_results.report   (saved report snapshot; the counsellor chart resolves its
--                                  entrance-exam / college tables by cluster+industry name)
--   - counsellor_charts JSON tables (counsellor-saved rows carry a `cluster` string)
-- The JSON rewrite only touches `"cluster": "<old name>"` key/value pairs, so the
-- "Aviation" *industry* name is left alone.

DO $$
DECLARE
  m record;
  keep_id text;
BEGIN
  FOR m IN
    SELECT * FROM (VALUES
      ('Arts, Design & Creative', 'Media & Entertainment', 'Creative Arts, Design & Media'),
      ('Logistics & Maritime',    'Aviation',              'Mobility, Transportation & Logistics')
    ) AS t(keep_name, drop_name, new_name)
  LOOP
    -- Target: an existing live cluster with the new name (re-run safe), else the first of the
    -- pair renamed in place, else the second of the pair renamed in place.
    SELECT id INTO keep_id FROM career_clusters
      WHERE name = m.new_name AND "deletedAt" IS NULL LIMIT 1;
    IF keep_id IS NULL THEN
      SELECT id INTO keep_id FROM career_clusters
        WHERE name IN (m.keep_name, m.drop_name) AND "deletedAt" IS NULL
        ORDER BY (name = m.keep_name) DESC, "createdAt" ASC LIMIT 1;
      IF keep_id IS NULL THEN
        RAISE NOTICE 'merge_career_clusters: neither "%" nor "%" exists, skipping', m.keep_name, m.drop_name;
        CONTINUE;
      END IF;
      UPDATE career_clusters SET name = m.new_name, "updatedAt" = now() WHERE id = keep_id;
    END IF;

    -- Move live industries of the other cluster(s) in the pair under the target. If an
    -- industry name already exists live under the target this fails loudly on the partial
    -- unique index, which is what we want (needs a manual decision).
    UPDATE career_industries
      SET "clusterId" = keep_id, "updatedAt" = now()
      WHERE "clusterId" IN (
        SELECT id FROM career_clusters
        WHERE name IN (m.keep_name, m.drop_name) AND id <> keep_id AND "deletedAt" IS NULL
      );

    UPDATE career_clusters
      SET "deletedAt" = now(), "updatedAt" = now()
      WHERE name IN (m.keep_name, m.drop_name) AND id <> keep_id AND "deletedAt" IS NULL;
  END LOOP;
END $$;

-- Plain-text copies of the cluster name.
UPDATE ug_courses SET "careerCluster" = 'Creative Arts, Design & Media'
  WHERE "careerCluster" IN ('Arts, Design & Creative', 'Media & Entertainment');
UPDATE ug_courses SET "careerCluster" = 'Mobility, Transportation & Logistics'
  WHERE "careerCluster" IN ('Logistics & Maritime', 'Aviation');

UPDATE domain_weights SET cluster = 'Creative Arts, Design & Media'
  WHERE cluster IN ('Arts, Design & Creative', 'Media & Entertainment');
UPDATE domain_weights SET cluster = 'Mobility, Transportation & Logistics'
  WHERE cluster IN ('Logistics & Maritime', 'Aviation');

-- JSON snapshots: rewrite only `"cluster": "<old>"` pairs (jsonb::text always renders as
-- `"key": "value"` with one space).
CREATE FUNCTION pwc_merge_cluster_names(j jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $fn$
  SELECT CASE WHEN j IS NULL THEN NULL ELSE
    replace(replace(replace(replace(j::text,
      '"cluster": "Arts, Design & Creative"', '"cluster": "Creative Arts, Design & Media"'),
      '"cluster": "Media & Entertainment"',   '"cluster": "Creative Arts, Design & Media"'),
      '"cluster": "Logistics & Maritime"',    '"cluster": "Mobility, Transportation & Logistics"'),
      '"cluster": "Aviation"',                '"cluster": "Mobility, Transportation & Logistics"')::jsonb
  END
$fn$;

UPDATE assessment_results
  SET report = pwc_merge_cluster_names(report)
  WHERE report::text ~ '"cluster": "(Arts, Design & Creative|Media & Entertainment|Logistics & Maritime|Aviation)"';

UPDATE counsellor_charts SET
    "rawData"                   = pwc_merge_cluster_names("rawData"),
    "careerCompassClusterTable" = pwc_merge_cluster_names("careerCompassClusterTable"),
    "careerCompassTable"        = pwc_merge_cluster_names("careerCompassTable"),
    "collegesTable"             = pwc_merge_cluster_names("collegesTable"),
    "entranceExamsTable"        = pwc_merge_cluster_names("entranceExamsTable"),
    "graduationTable"           = pwc_merge_cluster_names("graduationTable"),
    "streamFitTable"            = pwc_merge_cluster_names("streamFitTable")
  WHERE concat_ws(' ', "rawData"::text, "careerCompassClusterTable"::text, "careerCompassTable"::text,
                  "collegesTable"::text, "entranceExamsTable"::text, "graduationTable"::text,
                  "streamFitTable"::text)
        ~ '"cluster": "(Arts, Design & Creative|Media & Entertainment|Logistics & Maritime|Aviation)"';

DROP FUNCTION pwc_merge_cluster_names(jsonb);
