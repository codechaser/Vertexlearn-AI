FROM node:22-alpine
WORKDIR /app
COPY server.mjs ./server.mjs
ENV NODE_ENV=production
USER node
EXPOSE 2359
CMD ["node", "server.mjs"]
