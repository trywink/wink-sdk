# Source this file before fetching, verifying or publishing a tagged release.
release_source() {
    [[ $GITHUB_REPOSITORY == trywink/wink-sdk && $GITHUB_SHA =~ ^[0-9a-f]{40}$ ]] || return 1
    [[ $1 =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || return 1
    if [[ $GITHUB_REF == "refs/tags/build/$1" && $GITHUB_EVENT_NAME == push ]]; then
        echo "$GITHUB_SHA"
    elif [[ $1 == 0.1.0 && $GITHUB_REF == refs/heads/main && $GITHUB_EVENT_NAME == workflow_dispatch &&
            ${WINK_RECOVER_010:-} == 52824462750 ]]; then
        echo 959dcdbdf5659b3e392788706cfa01031e03645c
    else
        return 1
    fi
}
