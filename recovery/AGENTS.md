# Recovery engineering workflow

Follow root AGENTS.md and STATUS.md. Read rboot-analysis.md plus the specific implementation. Treat slot-selection evidence, actual flash state, stock filesystem health and hardware recovery as distinct checks. Model failure modes offline before any design change; validate hashes, flags, bounds and potential power loss. Never erase/write boot/config sectors, initiate a restore, or authorize a trial by inference from CI. Explicit owner approval and a demonstrated recovery path are prerequisites for physical actions.
