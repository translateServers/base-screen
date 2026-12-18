---
name: base-screen-screen-authoring
description: Design or revise a Base Screen Screen Document, visualization, dashboard, or embedded panel using the host's current material and data catalogs. Use when composing or editing screens, not when integrating the package or authoring a material.
---

# Base Screen screen authoring

Create a Screen Document candidate that fits the consuming application's actual catalog, data, design rules, and target display. Base Screen defines the document and rendering contracts. The host supplies the components, datasets, assets, visual language, permissions, and persistence flow.

## Establish the host context

- Read the consumer's installed `base-screen` version, public exports, and current document schema before choosing APIs or document fields. Use the installed package's contracts as the authority.
- Find the host's current material catalog, dataset and resource catalogs, visual guidelines, and target canvas or display size. A Base Screen material catalog is per runtime instance, so do not assume the built-in catalog or example materials are installed in the host.
- For an existing screen, read the exact target document and preserve unrelated components, stable IDs, bindings, and user-authored Blueprint behavior.
- If the host provides a Codex Skill or MCP for material discovery, data samples, or design rules, use it. Treat live host metadata as authoritative for that host.

## Use the Screen MCP when it is configured

- Read the target with `get_screen`; use the full document when making a candidate and the summary for orientation.
- Obtain the current material catalog, dataset definitions and samples, asset references, and granted Blueprint capabilities from the host. The Screen MCP does not fetch these.
- For a new full-screen request, use `compile_screen_intent` with the supplied catalog and references when its intent format fits the request. For a targeted edit, use `apply_screen_commands` against the snapshot.
- `apply_screen_commands` is stateless. Omit `document` for the first edit from the loaded snapshot, then pass each successful response's `document` into the next call to continue a multi-step candidate.
- Check the result with `validate_screen` and `audit_screen`. Use `simulate_blueprint` for requested interactions and `diff_screens` for revisions.
- `export_screen` returns canonical JSON. MCP operations return candidates and never save the host project.

## Compose the screen

- Match the requested information hierarchy and host design language. Choose material types from the current catalog based on their declared purpose, data shape, binding roles, defaults, styles, events, and container capability.
- Keep each material responsible for one visual or data task. Compose headings, labels, units, surfaces, and decoration from catalog materials when that matches the host's design system.
- Bind tabular datasets through document-level data source instances and declared material roles. Use only real catalog field IDs, resource identities, parameters, events, and Blueprint capabilities supplied by the host.
- Use `compile_screen_intent` when the Screen MCP is available and its current material catalog, references, and capability grants are available. Review its issues and warnings before accepting the candidate.
- If a needed material or data capability is missing, report the gap and route it through the host's material or data authoring workflow. Do not invent a material type, manifest, data field, asset, or service.

## Validate and hand off

- Validate the candidate with the installed `base-screen/contracts` parser or the configured Screen MCP. Review diagnostics, layout overflow, bindings, and Blueprint behavior when present.
- Use the host's live Designer or Viewer to confirm visual fit, loading and error states, and interactions. Document-level validation does not render the host application.
- The Screen MCP works on a document snapshot and returns candidates. Persist through the host's normal save flow, with its revision and conflict checks.
- Report the candidate artifact, selected material and data sources, validation performed, and any host behavior that still needs live verification.

For package installation, runtime setup, ports, lifecycle, and framework bridges, use `base-screen-host-integration`. For L2/L3 online material drafts, use `base-screen-online-component-authoring` together with the host's authoring instructions.
