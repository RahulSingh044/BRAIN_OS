export async function backendRequest(endpoint, method, data) {
    return fetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/api/v1${endpoint}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: data ? JSON.stringify(data) : undefined
    });
}

export async function backendFormRequest(endpoint, method, formData) {
    return fetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/api/v1${endpoint}`, {
        method,
        body: formData
    });
}
