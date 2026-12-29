#!/bin/sh
# Uploads one post to instapigeon and schedules it. Needs only curl.
#
#   export SCHEDULER_URL=http://nas.local:8787
#   export SCHEDULER_TOKEN=...            # the apiToken in the service's config.json; never write it in a script you share
#   ./upload.sh "Title" caption.txt folder-with-files [first-day]
#
# The folder holds the pictures (01.jpg, 02.jpg, ... become the carousel, in name order) and, if you
# have one, a video (reel.mp4 becomes the Reel and the Story). A second video whose name starts with
# "story" (story.mp4) is posted as the Story instead of the Reel video. first-day is optional, e.g.
# 2026-12-24; without it the post takes the next free day at your usual time.
set -eu

[ $# -ge 3 ] || { echo "usage: $0 \"Title\" caption.txt folder [YYYY-MM-DD]" >&2; exit 2; }
: "${SCHEDULER_URL:?set SCHEDULER_URL, e.g. http://nas.local:8787}"
: "${SCHEDULER_TOKEN:?set SCHEDULER_TOKEN to the apiToken of the service}"
title=$1; caption_file=$2; folder=$3; day=${4:-}

# Turns a text file into one JSON string (escapes quotes, backslashes, line breaks).
json_string() { awk 'BEGIN{ORS="";print "\""} {gsub(/\\/,"\\\\");gsub(/"/,"\\\"");gsub(/\t/,"\\t");gsub(/\r/,"");if(NR>1)print "\\n";print} END{print "\""}' "$1"; }
call() { curl -fsS -H "Authorization: Bearer $SCHEDULER_TOKEN" "$@"; }

printf '%s' "$title" > "${TMPDIR:-/tmp}/instapigeon-title.$$"
body="{\"title\":$(json_string "${TMPDIR:-/tmp}/instapigeon-title.$$"),\"caption\":$(json_string "$caption_file")}"
rm -f "${TMPDIR:-/tmp}/instapigeon-title.$$"

id=$(call -X POST -H 'Content-Type: application/json' -d "$body" "$SCHEDULER_URL/api/posts" | sed -n 's/.*"id":"\([a-f0-9]*\)".*/\1/p')
[ -n "$id" ] || { echo "The service did not create the post." >&2; exit 1; }

for file in "$folder"/*.jpg "$folder"/*.jpeg "$folder"/*.mp4 "$folder"/*.mov; do
  [ -f "$file" ] || continue
  echo "uploading $(basename "$file")"
  call -X PUT --data-binary "@$file" -H 'Content-Type: application/octet-stream' "$SCHEDULER_URL/api/posts/$id/files/$(basename "$file")" > /dev/null \
    || { call -X DELETE "$SCHEDULER_URL/api/posts/$id" || true; echo "Upload failed; the post was removed again." >&2; exit 1; }
done

if [ -n "$day" ]; then plan="{\"date\":\"$day\"}"; else plan='{}'; fi
call -X POST -H 'Content-Type: application/json' -d "$plan" "$SCHEDULER_URL/api/posts/$id/schedule" \
  | tr ',' '\n' | grep -E '"(kind|when)"' | tr -d '"{}[]' | paste -sd' ' - | sed 's/kind:/\n  /g'
echo
echo "Scheduled. Look at it on $SCHEDULER_URL"
