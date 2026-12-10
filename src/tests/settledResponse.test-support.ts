/** What a hook test reads from the response `handle` returns for a redirect or an error status. */
export async function settled(pending: Response | void | PromiseLike<Response | void>) {
	const response = (await pending) as Response;
	return {
		status: response.status,
		location: response.headers.get('location'),
		body: { message: await response.text() }
	};
}
