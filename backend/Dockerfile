FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
RUN npm ci
COPY backend backend
RUN npm --workspace backend run build
ENV NODE_ENV=production
EXPOSE 4000
CMD ["npm", "--workspace", "backend", "start"]
