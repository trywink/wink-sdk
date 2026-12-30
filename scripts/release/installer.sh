#!/bin/bash
# Receive an unpublished delivery from this repository only.
set -euo pipefail
version=${1:?version}
dist=${2:?asset directory}
source "$(dirname "$0")/source.sh"
sdk=$(release_source "$version")
[[ ${WINK_DELIVERY_BOT_ID:-} =~ ^[1-9][0-9]*$ ]] || { echo "Configure WINK_DELIVERY_BOT_ID"; exit 1; }
endpoint="repos/trywink/wink-sdk/releases"
tag="delivery/$version/$sdk"
for ((attempt=0; attempt<330; attempt++)); do
    matches=$(gh api --paginate --slurp "$endpoint?per_page=100" |
        jq -ce --arg tag "$tag" '[.[][]|select(.tag_name==$tag)]')
    if [[ $matches != '[]' ]]; then
        draft=$(jq -ce --arg bot "$WINK_DELIVERY_BOT_ID" --arg sdk "$sdk" '
            select(length==1) | .[0] | select(.draft==true and .prerelease==true and
            .target_commitish==$sdk and .author.type=="Bot" and (.author.id|tostring)==$bot)' <<< "$matches")
        if jq -e '.assets|length>=2' <<< "$draft" >/dev/null; then break; fi
    fi
    sleep 20
done
host=$(jq -er '.body|capture("^WinkHostCommit=(?<sha>[a-f0-9]{40})$").sha' <<< "${draft:-null}")
[[ "$host" =~ ^[0-9a-f]{40}$ ]]
jq -e '[.assets[].name]|sort==["Wink-FFmpeg-source.tar.gz","Wink.dmg"]' <<< "$draft" >/dev/null
mkdir -p "$dist"
for name in Wink.dmg Wink-FFmpeg-source.tar.gz; do
    asset=$(jq -ce --arg name "$name" --arg bot "$WINK_DELIVERY_BOT_ID" '
        .assets[]|select(.name==$name and .state=="uploaded" and (.uploader.id|tostring)==$bot
        and .size>0 and .size<=536870912)' <<< "$draft")
    id=$(jq -er .id <<< "$asset")
    digest=$(jq -er .digest <<< "$asset")
    [[ "$id" =~ ^[1-9][0-9]*$ && "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
    gh api -H 'Accept: application/octet-stream' "$endpoint/assets/$id" > "$dist/$name"
    echo "${digest#sha256:}  $dist/$name" | shasum -a 256 -c -
done
echo "host=$host" >> "$GITHUB_OUTPUT"
