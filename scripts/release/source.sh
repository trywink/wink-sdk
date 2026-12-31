# Source this file before fetching, verifying or publishing a tagged release.
release_source() {
    [[ $GITHUB_REPOSITORY == trywink/wink-sdk && $GITHUB_SHA =~ ^[0-9a-f]{40}$ ]] || return 1
    [[ $1 =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || return 1
    if [[ $GITHUB_REF == "refs/tags/build/$1" && $GITHUB_EVENT_NAME == push ]]; then
        echo "$GITHUB_SHA"
    else
        return 1
    fi
}
