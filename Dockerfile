FROM node:24-alpine
WORKDIR /app
RUN mkdir -p /data && chown node:node /data
COPY --chown=node:node package.json server.js ./
COPY --chown=node:node *.js *.css *.html prepare.cjs ./
RUN node prepare.cjs
USER node
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0 DATA_DIR=/data
EXPOSE 8080
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node","server.js"]
