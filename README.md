# drone-portainer

> Drone portainer plugin to update a portainer stack with a docker compose file.

[![Docker Image CI](https://github.com/robkaandorp/drone-portainer/actions/workflows/docker-image.yml/badge.svg)](https://github.com/robkaandorp/drone-portainer/actions/workflows/docker-image.yml)

## Version history

| Version       | Remark                                                                                                                        |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| v1.2.0        | Replace axios with native Node.js fetch (zero runtime dependencies).                                                          |
| v1.1.0        | Update npm packages, upgrade to Node.js 26 LTS base image.                                                                    |
| v1.0.0        | First tagged GitHub release. Semantic versioning, axios security update (1.20.0), Node.js 24 LTS base image.                  |
| v2.16 / v2.16.N | Previous Portainer-version-based tags; no longer updated.                                                                   |

See [CHANGELOG.md](CHANGELOG.md) for release details.

## Releases

The version comes from `package.json`; bump it on `develop` before merging to `master`, and update `CHANGELOG.md` by moving the `[Unreleased]` entries under the new version. A push to `master` publishes `:v<version>` and `:latest` to Docker Hub and creates GitHub release `v<version>`. Publishing fails if that version was already released.

## Usage

This image can be used as a drone plugin to deploy a compose file to portainer. For example:

``` yaml
---
kind: pipeline
type: docker
name: default

- name: deploy
  image: robkaandorp/drone-portainer
  settings:
    portainer_url: http://<ip or hostname>:9000
    portainer_username:
      from_secret: portainer_username
    portainer_password:
      from_secret: portainer_password
    portainer_allow_self_signed: true # Optional. Use only when Portainer HTTPS uses a self-signed certificate.
    endpoint: primary # The endpoint name in portainer, most of the time this is 'primary' or 'local'.
    registry: <URL of private registry>
    image: example/example-image
    image_tag: ${DRONE_COMMIT_BRANCH}-${DRONE_BUILD_NUMBER}
    stack_name: example-stack
    standalone: false
    compose_environment:
      from_secret: compose_environment
```

You can pin the plugin image to `robkaandorp/drone-portainer:v1.0.0` when you want to use a specific release.

The compose file should be named `docker-compose.yml` and be placed in the root of the workspace.
The stack wil be created when it does not exist and updated if it does exist. Example of compose file:

``` yaml
version: "3.5"

services:

  example-service:
    image: $imageName
    restart: always
    ports:
      - 8080:8080
```

The `$imageName` and `$stackName` environment is already set and need not be supplied through `compose_environment`.

The plugin will pull the image before applying the compose file. If it needs to be pulled from a private
registry, the registry and authentication should be configured in portainer. The limitation is you can only 
supply one image in the settings. The compose file can specify more images, but the others will not be pulled
automatically by portainer (at the time of this writing).

The `compose_environment` can be used to supply environment settings to the stack. This is optional. It should be in
the form of a json object:

``` yaml
    compose_environment:
      key1: value1
      key2: value2
```

When setting the `compose_environment` from a secret, use json notation in the secret:

``` json
{
    "key1": "value1",
    "key2": "value2"
}
```

If you are using portainer without swarm, set the standalone option to `true`. By default, drone is using the swarm version.

When `portainer_allow_self_signed` is `true`, the plugin skips TLS certificate verification for Portainer API requests.
When running outside Drone settings, use environment variable `PORTAINER_ALLOW_SELF_SIGNED=true`.
Only enable this when your Portainer endpoint uses a self-signed certificate and you trust the network/path.
