function staticString(node) {
	return node?.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : node?.value;
}

export default {
	meta: { type: 'problem', schema: [] },
	create(context) {
		function report(node) {
			context.report({
				node,
				message:
					'Use guardUnsavedWork from $lib/web/unsavedWork.svelte or onDeparture from $lib/stores/core/unsavedWork.svelte. Import other navigation functions by name.'
			});
		}
		return {
			CallExpression(node) {
				const { callee, arguments: args } = node;
				const listener = callee.computed ? staticString(callee.property) : (callee.property?.name ?? callee.name);
				if (listener === 'addEventListener' && staticString(args[0]) === 'beforeunload') return report(node);
				if (staticString(args[1]) !== 'beforeunload') return;
				const binding = callee.object ?? callee;
				const reference = context.sourceCode.getScope(node).references.find((ref) => ref.identifier === binding);
				const definition = reference?.resolved?.defs[0];
				if (definition?.parent?.source?.value !== 'svelte/events') return;
				if (
					(definition.node.imported?.name ?? staticString(definition.node.imported)) === 'on' ||
					(definition.node.type === 'ImportNamespaceSpecifier' && listener === 'on')
				)
					report(node);
			},
			"SvelteElement[name.name='svelte:window'] SvelteDirective[kind='EventHandler'][key.name.name='beforeunload']":
				report,
			AssignmentExpression({ left }) {
				if ((left.computed ? staticString(left.property) : left.property?.name) === 'onbeforeunload') report(left);
			},
			"SvelteElement[name.name='svelte:window'] SvelteAttribute[key.name='onbeforeunload']": report,
			"ImportDeclaration[source.value='$app/navigation'] > ImportSpecifier:matches([imported.name='beforeNavigate'],[imported.value='beforeNavigate'])":
				report,
			"ExportNamedDeclaration[source.value='$app/navigation'] > ExportSpecifier:matches([local.name='beforeNavigate'],[local.value='beforeNavigate'])":
				report,
			"ImportDeclaration[source.value='$app/navigation'] > ImportNamespaceSpecifier": report,
			"ExportAllDeclaration[source.value='$app/navigation']": report,
			ImportExpression(node) {
				if (staticString(node.source) === '$app/navigation') report(node);
			}
		};
	}
};
