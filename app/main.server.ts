// Entry of the build-time rendering: every route is written as a static page, no server runs afterwards.
import { mergeApplicationConfig } from '@angular/core';
import { BootstrapContext, bootstrapApplication } from '@angular/platform-browser';
import { provideServerRendering, withRoutes } from '@angular/ssr';
import { App } from './app';
import { appConfig } from './app.config';
import { serverRoutes } from './app.routes.server';

const config = mergeApplicationConfig(appConfig, { providers: [provideServerRendering(withRoutes(serverRoutes))] });

export default (context: BootstrapContext) => bootstrapApplication(App, config, context);
