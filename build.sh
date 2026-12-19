#!/bin/sh
# בנייה: npm i @babylonjs/core@9.40.0 @babylonjs/loaders@9.40.0 @babylonjs/serializers@9.40.0 3d-tiles-renderer@0.5.5 esbuild
npx esbuild src/main.js --bundle --minify --format=iife --target=es2020 --outfile=app.js
