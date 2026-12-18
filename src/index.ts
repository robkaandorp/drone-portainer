import fs from 'fs';

const portainerUrl      = process.env.PLUGIN_PORTAINER_URL;
const portainerUsername = process.env.PLUGIN_PORTAINER_USERNAME;
const portainerPassword = process.env.PLUGIN_PORTAINER_PASSWORD;
const registry          = process.env.PLUGIN_REGISTRY;
const image             = process.env.PLUGIN_IMAGE;
const imageTag          = process.env.PLUGIN_IMAGE_TAG;
const stackName         = process.env.PLUGIN_STACK_NAME;
const endpoint          = process.env.PLUGIN_ENDPOINT;
const composeEnvStr     = process.env.PLUGIN_COMPOSE_ENVIRONMENT;
let   dockerComposeFile = process.env.PLUGIN_COMPOSE_FILE;
const standalone        = process.env.PLUGIN_STANDALONE;
const forcePull         = process.env.PLUGIN_FORCE_PULL;
const allowSelfSigned   = process.env.PLUGIN_PORTAINER_ALLOW_SELF_SIGNED ?? process.env.PORTAINER_ALLOW_SELF_SIGNED;
const portainerAllowSelfSigned = !!allowSelfSigned && ["true", "1", "yes", "on"].includes(allowSelfSigned.toLowerCase());

let additionalComposeEnv: { [key: string]: string } = {};

if (composeEnvStr && composeEnvStr !== '') {
    additionalComposeEnv = JSON.parse(composeEnvStr);
}

if (!dockerComposeFile || dockerComposeFile === '') {
    dockerComposeFile = "docker-compose.yml";
}

const imageName = `${registry}/${image}`;

if (!portainerUrl) {
    console.error("PLUGIN_PORTAINER_URL is not set");
    process.exit(1);
}

if (portainerAllowSelfSigned) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    console.warn("WARNING: TLS certificate verification is disabled for Portainer requests.");
}

const apiBaseUrl = `${portainerUrl.replace(/\/+$/, "")}/api`;
let bearerToken: string | undefined;

interface ApiRequestOptions {
    headers?: Record<string, string>;
    params?: Record<string, string | number | boolean | undefined>;
    body?: unknown;
}

interface ApiResponse<T = any> {
    status: number;
    statusText: string;
    data: T;
}

async function apiRequest<T = any>(
    method: "GET" | "POST" | "PUT",
    path: string,
    options: ApiRequestOptions = {}
): Promise<ApiResponse<T>> {
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    let url = `${apiBaseUrl}${normalizedPath}`;

    if (options.params) {
        const searchParams = new URLSearchParams();
        for (const [key, value] of Object.entries(options.params)) {
            if (value !== undefined) {
                searchParams.append(key, String(value));
            }
        }
        const queryString = searchParams.toString();
        if (queryString) {
            url += (url.includes("?") ? "&" : "?") + queryString;
        }
    }

    const headers: Record<string, string> = {
        Accept: "application/json, text/plain, */*",
        ...options.headers,
    };

    if (bearerToken) {
        headers["Authorization"] = `Bearer ${bearerToken}`;
    }

    let body: string | undefined;
    if (options.body !== undefined) {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(options.body);
    }

    const response = await fetch(url, {
        method,
        headers,
        body,
    });

    const text = await response.text();
    let data: unknown = text;
    if (text.length > 0) {
        try {
            data = JSON.parse(text);
        } catch {
            // Keep raw text (e.g. NDJSON streams from Docker image pull or plain-text errors)
        }
    }

    return {
        status: response.status,
        statusText: response.statusText,
        data: data as T,
    };
}

(async function() {

    // Authenticate with portainer and set the bearer token
    const authResponse = await apiRequest<{ jwt: string }>("POST", "/auth", {
        body: { Username: portainerUsername, Password: portainerPassword }
    });

    if (authResponse.status !== 200) {
        console.error("Login failed");
        console.error(authResponse);
        process.exit(1);
    }

    bearerToken = authResponse.data.jwt;

    const endpointsResponse = await apiRequest<{ Id: number; Name: string }[]>("GET", "/endpoints");

    if (endpointsResponse.status !== 200) {
        console.error("Get endpoints failed");
        console.error(endpointsResponse);
        process.exit(1);
    }


    // Find the endpoint id
    const localEp = endpointsResponse.data.find(ep => ep.Name === endpoint);

    if (!localEp){
        console.error(`Endpoint ${endpoint} not found`);
        process.exit(1);
    }


    // Check if the private registry is registered with portainer
    const registriesResponse = await apiRequest<{ Id: number; URL: string }[]>("GET", "/registries");

    if (registriesResponse.status !== 200) {
        console.error("Get registries failed");
        console.error(registriesResponse);
        process.exit(1);
    }

    const registryFromList = registriesResponse.data.find(reg => reg.URL === registry);

    if (!registryFromList) {
        console.error("Registry not configured in portainer");
        process.exit(1);
    }


    // Supply a 'X-Registry-Auth' header to work with portainer
    const xRegistryAuth = { registryId: registryFromList.Id };
    const xRegistryAuthStr = Buffer.from(JSON.stringify(xRegistryAuth)).toString("base64");

    // Pull the image
    const imageResponse = await apiRequest("POST", `/endpoints/${localEp.Id}/docker/images/create`, {
        headers: { "X-Registry-Auth": xRegistryAuthStr },
        params: { fromImage: imageName, tag: imageTag },
        body: {}
    });

    if (imageResponse.status !== 200){
        console.error("Could not pull image");
        console.error(imageResponse);
        process.exit(1);
    }


    let stackParams: Record<string, string> | undefined;
    let swarmId = "";
    if (!standalone) {
        // Find the swarm id
        const swarmResponse = await apiRequest<{ ID: string }>("GET", `/endpoints/${localEp.Id}/docker/swarm`);

        if (swarmResponse.status !== 200) {
            console.error("Could not get swarm id");
            console.error(swarmResponse);
            process.exit(1);
        }

        swarmId = swarmResponse.data.ID;

        console.log(`Swarm id: ${swarmId}`);
        stackParams = {
            filters: JSON.stringify({ SwarmID: swarmId })
        };
    }

    // Find the stack to update
    const stacksResponse = await apiRequest<{ Id: number; Name: string }[]>("GET", "/stacks", {
        params: stackParams
    });

    if (stacksResponse.status !== 200) {
        console.error("Could not get list of stacks");
        console.error(stacksResponse);
        process.exit(1);
    }

    // Update the stack
    const stackToUpdate = stacksResponse.data.find(stack => stack.Name === stackName);

    // Read docker-compose.yml
    let composeFile: Buffer;

    try {
        composeFile = fs.readFileSync(dockerComposeFile);
    } catch (e) {
        console.error(`Could not read compose file ${dockerComposeFile}`);
        console.error(e);
        process.exit(1);
    }

    const composeEnvArray = [
        { "name": "imageTag", "value": `${imageTag}` },
        { "name": "imageName", "value": `${imageName}:${imageTag}` },
        { "name": "stackName", "value": stackName }
    ];

    if (additionalComposeEnv) {
        Object.keys(additionalComposeEnv).forEach(k => composeEnvArray.push({ "name": k, "value": additionalComposeEnv[k] }));
    }

    if (!stackToUpdate) {
        console.log(`Creating stack ${stackName}`);
        let operationType = 2;

        let stackCreateOptions: {
            Name: string | undefined;
            StackFileContent: string;
            Env: { name: string; value: string | undefined }[];
            Prune: boolean;
            SwarmID?: string;
        } = {
            Name: stackName,
            StackFileContent: composeFile.toString(),
            Env: composeEnvArray,
            Prune: true
        };

        if (!standalone) {
            operationType = 1;
            const swarmOptions = { SwarmID: swarmId };
            stackCreateOptions = { ...stackCreateOptions, ...swarmOptions };
        }

        const stackCreateResponse = await apiRequest("POST", "/stacks", {
            params: {
                type: operationType,
                method: "string",
                endpointId: localEp.Id
            },
            body: stackCreateOptions
        });

        if (stackCreateResponse.status !== 200) {
            console.error("Could not create stack");
            console.error(stackCreateResponse);
            process.exit(1);
        }
    } else {
        console.log(`Updating stack ${stackToUpdate.Id} - ${stackToUpdate.Name}`);

        const stackUpdateResponse = await apiRequest("PUT", `/stacks/${stackToUpdate.Id}`, {
            params: { endpointId: localEp.Id },
            body: {
                id: stackToUpdate.Id,
                StackFileContent: composeFile.toString(),
                Env: composeEnvArray,
                Prune: true,
                PullImage: !!forcePull,
            }
        });

        if (stackUpdateResponse.status !== 200) {
            console.error("Could not update stack");
            console.error(stackUpdateResponse);
            process.exit(1);
        }
    }

    console.log("-- done --");
})();
