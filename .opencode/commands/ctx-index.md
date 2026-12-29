---
description: Setup | Index this repository or selected paths into CTX
---

Index this repository into CTX.

Arguments:
- `$ARGUMENTS`: optional path arguments

!`'C:\Users\Thanh Marine\.cargo\bin\ctx.exe' --repo-root 'H:\OpenCode-AutoPilot' index $ARGUMENTS`

Rules:
- run only the exact CTX command above
- do not glob files or inspect the filesystem manually
- do not infer indexed files from repository contents

Then show the output first.
If `indexed_files:` is present, explain that field in one short sentence only.
